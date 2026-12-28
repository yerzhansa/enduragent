import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineConfig } from "../src/host-ports.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { testModelProfiles } from "./helpers/model-profiles.js";

function config(model: string): EngineConfig {
  return {
    dataSource: "platform",
    llm: { provider: "anthropic", model, apiKey: "synthetic-key" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "",
    },
    models: testModelProfiles({ provider: "anthropic", chat: model }),
    contextWindowTokens: 200_000,
    compactContextWindowTokens: 200_000,
  };
}

async function chatMaxTokens(model: string): Promise<number | undefined> {
  const bodies: { readonly max_tokens?: number }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init: { readonly body?: string }) => {
      bodies.push(JSON.parse(init.body ?? "{}") as { readonly max_tokens?: number });
      return new Response(JSON.stringify({ error: { message: "synthetic stop" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  const { LLM } = await import("../src/llm.js");
  const llm = new LLM(config(model), llmTestPorts());
  await llm.generate({ prompt: "synthetic", caller: "chat" }).catch((error: unknown) => error);
  return bodies.at(-1)?.max_tokens;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the reply room a chat request asks Anthropic for", () => {
  it.each([
    "claude-opus-5-6",
    "claude-sonnet-5-6",
    "claude-sonnet-5-5",
    "claude-opus-5-5",
    "claude-haiku-5-5",
    "claude-fable-5-2",
    "claude-sonnet-5",
  ])("is the model's full output size for %s, not the 4,096 of an unknown model", async (model) => {
    expect(await chatMaxTokens(model)).toBe(128_000);
  });

  it("is the model's full output size for claude-haiku-4-5-20251001", async () => {
    expect(await chatMaxTokens("claude-haiku-4-5-20251001")).toBe(64_000);
  });
});
