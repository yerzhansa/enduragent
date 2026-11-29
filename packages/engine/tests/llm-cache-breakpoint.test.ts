import { describe, it, expect } from "vitest";
import { cacheBreakpointKey } from "../src/llm.js";

// Direct Anthropic, and Qwen or Anthropic models routed through OpenRouter, get
// explicit cache breakpoints (under that providerOptions key); every other
// provider — the other OpenRouter routes and direct Qwen included — caches
// automatically server-side or not at all, and stays on the plain-string path.
describe("cacheBreakpointKey", () => {
  const cases: Array<[string, string, "anthropic" | "openrouter" | undefined]> = [
    // direct Anthropic — the original, unchanged case
    ["anthropic", "claude-sonnet-4-6", "anthropic"],
    // Qwen and Anthropic routed through OpenRouter need explicit markers there
    ["openrouter", "qwen/qwen-plus", "openrouter"],
    ["openrouter", "qwen/qwen3-max", "openrouter"],
    ["openrouter", "qwen/qwen-2.5-72b-instruct", "openrouter"],
    ["openrouter", "anthropic/claude-sonnet-4.6", "openrouter"],
    ["openrouter", "anthropic/claude-sonnet-5", "openrouter"],
    // other OpenRouter routes stay untouched (auto-cache, or out of scope)
    ["openrouter", "deepseek/deepseek-chat", undefined],
    ["openrouter", "z-ai/glm-4.6", undefined],
    ["openrouter", "moonshotai/kimi-k2", undefined],
    ["openrouter", "openai/gpt-5.4", undefined],
    ["openrouter", "google/gemini-3-pro", undefined],
    // direct Qwen (via @ai-sdk/alibaba) auto-caches — no breakpoint
    ["qwen", "qwen-plus", undefined],
    // every other direct provider never gets a breakpoint
    ["openai", "some-model", undefined],
    ["google", "some-model", undefined],
    ["deepseek", "some-model", undefined],
    ["minimax", "some-model", undefined],
    ["kimi", "some-model", undefined],
    ["zai", "some-model", undefined],
    ["openai-codex", "some-model", undefined],
  ];

  it.each(cases)("%s + %s → %s", (provider, model, expected) => {
    expect(cacheBreakpointKey(provider, model)).toBe(expected);
  });
});
