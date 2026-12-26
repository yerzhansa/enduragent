import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineConfig } from "../src/host-ports.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { openRouterTestConfig } from "./helpers/openrouter-wire.js";
import { testModelProfiles } from "./helpers/model-profiles.js";

const SILENCE_MS = 40;
const WORKING_MS = 400;
const QUIET_MS = 160;
const KEEP_ALIVE_EVERY_MS = 10;

type Frame = string | { readonly waitMs: number; readonly keepAlive?: string };

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function timedStream(frames: readonly Frame[], signal: AbortSignal | undefined): Response {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const aborted = (): boolean => signal?.aborted === true;
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        controller.error(signal.reason);
      });
      const sleep = (ms: number) =>
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, ms);
        });
      for (const frame of frames) {
        if (aborted()) return;
        if (typeof frame === "string") {
          controller.enqueue(encoder.encode(frame));
          continue;
        }
        for (let waited = 0; waited < frame.waitMs; waited += KEEP_ALIVE_EVERY_MS) {
          await sleep(KEEP_ALIVE_EVERY_MS);
          if (aborted()) return;
          if (frame.keepAlive !== undefined) controller.enqueue(encoder.encode(frame.keepAlive));
        }
      }
      if (!aborted()) controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function stubProvider(frames: readonly Frame[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: string | URL | Request, init?: RequestInit) =>
      timedStream(frames, init?.signal ?? undefined),
    ),
  );
}

const ANTHROPIC_PING = sse("ping", { type: "ping" });
const OPENROUTER_COMMENT = ": OPENROUTER PROCESSING\n\n";

function anthropicReply(input: {
  readonly beforeContent?: Frame;
  readonly whileThinking?: Frame;
}): Frame[] {
  return [
    sse("message_start", {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      },
    }),
    ...(input.beforeContent === undefined ? [] : [input.beforeContent]),
    ...(input.whileThinking === undefined
      ? []
      : [
          sse("content_block_start", {
            type: "content_block_start",
            index: 0,
            content_block: { type: "thinking", thinking: "", signature: "" },
          }),
          input.whileThinking,
          sse("content_block_delta", {
            type: "content_block_delta",
            index: 0,
            delta: { type: "signature_delta", signature: "sig" },
          }),
          sse("content_block_stop", { type: "content_block_stop", index: 0 }),
        ]),
    sse("content_block_start", {
      type: "content_block_start",
      index: 1,
      content_block: { type: "text", text: "" },
    }),
    sse("content_block_delta", {
      type: "content_block_delta",
      index: 1,
      delta: { type: "text_delta", text: "Ride easy today." },
    }),
    sse("content_block_stop", { type: "content_block_stop", index: 1 }),
    sse("message_delta", {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 5 },
    }),
    sse("message_stop", { type: "message_stop" }),
  ];
}

function openRouterReply(beforeContent: Frame): Frame[] {
  const chunk = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`;
  const base = {
    id: "gen-1",
    object: "chat.completion.chunk",
    created: 1_700_000_000,
    model: "z-ai/glm-5.3:free",
  };
  return [
    beforeContent,
    chunk({
      ...base,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: "Ride easy today." },
          finish_reason: null,
        },
      ],
    }),
    chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }),
    chunk({
      ...base,
      choices: [],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
    "data: [DONE]\n\n",
  ];
}

function anthropicConfig(): EngineConfig {
  const models = testModelProfiles({ provider: "anthropic", chat: "claude-sonnet-5-5" });
  return {
    dataSource: "platform",
    llm: {
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      ["api" + "Key"]: "test-placeholder",
    } as unknown as EngineConfig["llm"],
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    models,
    contextWindowTokens: 100_000,
    compactContextWindowTokens: 100_000,
  };
}

async function chat(config: EngineConfig): Promise<string> {
  const { LLM } = await import("../src/llm.js");
  const llm = new LLM(config, {
    ...llmTestPorts(),
    chatStreamTimeouts: { ttftMs: SILENCE_MS, interChunkMs: SILENCE_MS, workingMs: WORKING_MS },
  });
  const result = await llm.generate({ prompt: "How should I ride today?", caller: "chat" });
  return result.text;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("chat stream watchdog — a provider that is alive is not a timeout", () => {
  it("waits through hidden thinking while Anthropic keeps pinging", async () => {
    stubProvider(
      anthropicReply({ whileThinking: { waitMs: QUIET_MS, keepAlive: ANTHROPIC_PING } }),
    );

    await expect(chat(anthropicConfig())).resolves.toBe("Ride easy today.");
  });

  it("waits through a thinking block that sends nothing at all", async () => {
    stubProvider(anthropicReply({ whileThinking: { waitMs: QUIET_MS } }));

    await expect(chat(anthropicConfig())).resolves.toBe("Ride easy today.");
  });

  it("waits before the first token while Anthropic keeps pinging", async () => {
    stubProvider(
      anthropicReply({ beforeContent: { waitMs: QUIET_MS, keepAlive: ANTHROPIC_PING } }),
    );

    await expect(chat(anthropicConfig())).resolves.toBe("Ride easy today.");
  });

  it("waits in a free-model queue while OpenRouter sends processing comments", async () => {
    stubProvider(openRouterReply({ waitMs: QUIET_MS, keepAlive: OPENROUTER_COMMENT }));

    await expect(chat(openRouterTestConfig("z-ai/glm-5.3:free"))).resolves.toBe("Ride easy today.");
  });
});

describe("chat stream watchdog — a provider that stopped is still a timeout", () => {
  it("gives up on a stream that sends nothing before the first token", async () => {
    stubProvider(anthropicReply({ beforeContent: { waitMs: QUIET_MS } }));

    await expect(chat(anthropicConfig())).rejects.toMatchObject({
      name: "TimeoutError",
      code: "CHAT_TTFT_TIMEOUT",
    });
  });

  it("gives up on keep-alives that never turn into a reply", async () => {
    stubProvider(
      anthropicReply({ beforeContent: { waitMs: WORKING_MS * 3, keepAlive: ANTHROPIC_PING } }),
    );

    await expect(chat(anthropicConfig())).rejects.toMatchObject({
      name: "TimeoutError",
      code: "CHAT_WORKING_TIMEOUT",
    });
  });

  it("gives up on thinking that never ends", async () => {
    stubProvider(anthropicReply({ whileThinking: { waitMs: WORKING_MS * 3 } }));

    await expect(chat(anthropicConfig())).rejects.toMatchObject({
      name: "TimeoutError",
      code: "CHAT_WORKING_TIMEOUT",
    });
  });
});
