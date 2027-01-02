import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineConfig, EngineLlmProvider } from "../src/host-ports.js";
import { coachTextUsesLowEffort } from "../src/caller-options.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { testModelProfiles } from "./helpers/model-profiles.js";

interface SentBody {
  readonly reasoning?: { readonly effort?: string };
  readonly reasoning_effort?: string;
  readonly thinking?: unknown;
  readonly max_output_tokens?: number;
  readonly max_tokens?: number;
  readonly generationConfig?: { readonly maxOutputTokens?: number };
}

function config(provider: EngineLlmProvider, model: string): EngineConfig {
  return {
    dataSource: "platform",
    llm: { provider, model, apiKey: "synthetic-key" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "",
    },
    models: testModelProfiles({ provider, chat: model }),
    contextWindowTokens: 200_000,
    compactContextWindowTokens: 200_000,
  };
}

async function sentBody(
  provider: EngineLlmProvider,
  model: string,
  caller: "chat" | "coach-text" | "intent-translation",
): Promise<SentBody> {
  const bodies: SentBody[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init: { readonly body?: string }) => {
      bodies.push(JSON.parse(init.body ?? "{}") as SentBody);
      return new Response(JSON.stringify({ error: { message: "synthetic stop" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  const { LLM } = await import("../src/llm.js");
  const llm = new LLM(config(provider, model), llmTestPorts());
  await llm
    .generate({
      prompt: "synthetic",
      caller,
      ...(caller === "intent-translation" ? { maxOutputTokens: 2_048 } : {}),
    })
    .catch((error: unknown) => error);
  const body = bodies.at(-1);
  if (body === undefined) throw new Error("no request was sent");
  return body;
}

function cap(body: SentBody): number | undefined {
  return body.max_output_tokens ?? body.max_tokens ?? body.generationConfig?.maxOutputTokens;
}

function effort(body: SentBody): string | undefined {
  return body.reasoning?.effort ?? body.reasoning_effort;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the coach's verdict request: effort, and no output cap of its own", () => {
  it.each(["gpt-6-astra", "gpt-6.3-astra", "gpt-5.2"])(
    "asks OpenAI's %s for low reasoning effort",
    async (model) => {
      const body = await sentBody("openai", model, "coach-text");
      expect(effort(body)).toBe("low");
    },
  );

  it("sends OpenAI's gpt-6.2-sol no reasoning field", async () => {
    const body = await sentBody("openai", "gpt-6.2-sol", "coach-text");
    expect(body.reasoning).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
  });

  it("sends OpenRouter no reasoning field", async () => {
    const body = await sentBody("openrouter", "deepseek/deepseek-v4.1-flash-1017", "coach-text");
    expect(body).not.toHaveProperty("reasoning");
    expect(body).not.toHaveProperty("reasoning_effort");
  });

  it("sends Anthropic no thinking", async () => {
    const body = await sentBody("anthropic", "claude-synthetic", "coach-text");
    expect(body.thinking).toBeUndefined();
  });

  it.each([
    ["google", "gemini-synthetic"],
    ["deepseek", "deepseek-synthetic"],
  ] as const)("sends %s the provider's default effort", async (provider, model) => {
    const body = await sentBody(provider, model, "coach-text");
    expect(effort(body)).toBeUndefined();
  });

  it.each([
    ["openai", "gpt-5.2"],
    ["openai", "gpt-6.2-sol"],
    ["openrouter", "deepseek/deepseek-v4.1-flash-1017"],
    ["google", "gemini-synthetic"],
    ["deepseek", "deepseek-synthetic"],
  ] as const)("sends %s %s no output cap", async (provider, model) => {
    expect(cap(await sentBody(provider, model, "coach-text"))).toBeUndefined();
  });

  it.each([
    ["openai", "gpt-6-astra"],
    ["anthropic", "claude-synthetic"],
  ] as const)(
    "sends %s %s only the limit a chat request gets, where the API needs one",
    async (provider, model) => {
      const verdict = cap(await sentBody(provider, model, "coach-text"));
      expect(verdict).toBeGreaterThan(2_000);
      expect(verdict).toBe(cap(await sentBody(provider, model, "chat")));
    },
  );

  it("passes a cap that a caller asks for through unchanged", async () => {
    const reasoning = await sentBody("openai", "gpt-5.2", "intent-translation");
    expect(reasoning.reasoning).toBeUndefined();
    expect(cap(reasoning)).toBe(2_048);
    const routed = await sentBody(
      "openrouter",
      "deepseek/deepseek-v4.1-flash-1017",
      "intent-translation",
    );
    expect(routed).not.toHaveProperty("reasoning");
    expect(cap(routed)).toBe(2_048);
  });

  it("chooses low effort for the providers that honour it", () => {
    expect(
      Object.fromEntries(
        (
          [
            ["openai", "gpt-6-astra"],
            ["openai", "gpt-5.2"],
            ["openai", "o3-synthetic"],
            ["openai", "gpt-6.2-sol"],
            ["openai", "gpt-5-chat-latest"],
            ["codex-agent", "gpt-6.2-sol"],
            ["anthropic", "claude-synthetic"],
            ["openai-codex", "gpt-5.4"],
            ["claude-cli", "sonnet"],
            ["openrouter", "deepseek/deepseek-v4.1-flash-1017"],
            ["google", "gemini-synthetic"],
            ["deepseek", "deepseek-synthetic"],
            ["qwen", "qwen-synthetic"],
            ["minimax", "minimax-synthetic"],
            ["kimi", "kimi-synthetic"],
            ["zai", "glm-synthetic"],
          ] as const
        ).map(([provider, model]) => [
          `${provider} ${model}`,
          coachTextUsesLowEffort(provider, model),
        ]),
      ),
    ).toEqual({
      "openai gpt-6-astra": true,
      "openai gpt-5.2": true,
      "openai o3-synthetic": true,
      "openai gpt-6.2-sol": false,
      "openai gpt-5-chat-latest": false,
      "codex-agent gpt-6.2-sol": true,
      "anthropic claude-synthetic": false,
      "openai-codex gpt-5.4": false,
      "claude-cli sonnet": false,
      "openrouter deepseek/deepseek-v4.1-flash-1017": false,
      "google gemini-synthetic": false,
      "deepseek deepseek-synthetic": false,
      "qwen qwen-synthetic": false,
      "minimax minimax-synthetic": false,
      "kimi kimi-synthetic": false,
      "zai glm-synthetic": false,
    });
  });
});
