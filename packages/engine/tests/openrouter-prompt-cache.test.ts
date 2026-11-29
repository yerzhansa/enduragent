import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SYSTEM_PROMPT_CACHE_BOUNDARY } from "../src/agent/system-prompt.js";
import type { UsageLedgerLine } from "../src/host-ports.js";
import { LLM } from "../src/llm.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { openRouterTestConfig, stubOpenRouter } from "./helpers/openrouter-wire.js";

const SYSTEM = `Stable coaching rules.${SYSTEM_PROMPT_CACHE_BOUNDARY}\n\nToday's athlete snapshot.`;
const EPHEMERAL = { type: "ephemeral" };

const usage = {
  prompt_tokens: 12_000,
  completion_tokens: 30,
  total_tokens: 12_030,
  cost: 0.0031,
  prompt_tokens_details: { cached_tokens: 10_000, cache_write_tokens: 1_500 },
};

const conversation: ModelMessage[] = [
  { role: "user", content: "What did I ride on Monday?" },
  { role: "assistant", content: "An easy hour." },
  { role: "user", content: "How should I ride today?" },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

async function send(model: string, mode: "generate" | "stream") {
  const sent = stubOpenRouter(model, usage);
  const lines: UsageLedgerLine[] = [];
  let now = 1_000;
  const llm = new LLM(openRouterTestConfig(model), {
    ...llmTestPorts(),
    usage: { append: (line: UsageLedgerLine) => lines.push(line) },
    now: () => now++,
  });
  await llm.generate({
    system: SYSTEM,
    messages: conversation,
    caller: mode === "stream" ? "chat" : "flush",
  });
  expect(sent).toHaveLength(1);
  return { body: sent[0]?.body ?? {}, lines };
}

function cacheMarkerCount(body: Record<string, unknown>): number {
  return JSON.stringify(body).split('"cache_control"').length - 1;
}

describe("prompt cache on the OpenRouter lane", () => {
  it.each(["generate", "stream"] as const)(
    "marks the instructions and the latest message on an Anthropic model (%s)",
    async (mode) => {
      const { body, lines } = await send("anthropic/claude-sonnet-5", mode);

      expect(body.messages).toEqual([
        {
          role: "system",
          content: [{ type: "text", text: "Stable coaching rules.", cache_control: EPHEMERAL }],
        },
        {
          role: "system",
          content: [
            {
              type: "text",
              text: expect.stringContaining("Today's athlete snapshot."),
              cache_control: EPHEMERAL,
            },
          ],
        },
        { role: "user", content: "What did I ride on Monday?" },
        { role: "assistant", content: "An easy hour." },
        {
          role: "user",
          content: [{ type: "text", text: "How should I ride today?", cache_control: EPHEMERAL }],
        },
      ]);
      expect(cacheMarkerCount(body)).toBe(3);
      expect(lines[0]).toMatchObject({
        provider: "openrouter",
        model: "anthropic/claude-sonnet-5",
        cacheReadTokens: 10_000,
        cacheWriteTokens: 1_500,
        providerReportedCostUsd: 0.0031,
      });
    },
  );

  it.each(["generate", "stream"] as const)(
    "sends no cache markers on a model that caches by itself (%s)",
    async (mode) => {
      const { body } = await send("deepseek/deepseek-v4-flash", mode);

      expect(cacheMarkerCount(body)).toBe(0);
    },
  );
});
