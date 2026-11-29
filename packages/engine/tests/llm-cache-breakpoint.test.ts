import { describe, it, expect } from "vitest";
import { cacheBreakpointKey } from "../src/llm.js";

describe("cacheBreakpointKey", () => {
  it("stamps direct Anthropic under the anthropic key", () => {
    expect(cacheBreakpointKey("anthropic", "claude-sonnet-4-6")).toBe("anthropic");
  });

  it.each([
    "qwen/qwen-plus",
    "qwen/qwen3-max",
    "qwen/qwen-2.5-72b-instruct",
    "anthropic/claude-sonnet-4.6",
    "anthropic/claude-sonnet-5",
  ])("stamps OpenRouter %s, which caches only with explicit markers", (model) => {
    expect(cacheBreakpointKey("openrouter", model)).toBe("openrouter");
  });

  it.each([
    "deepseek/deepseek-chat",
    "z-ai/glm-4.6",
    "moonshotai/kimi-k2",
    "openai/gpt-5.4",
    "google/gemini-3-pro",
  ])("leaves OpenRouter %s on the plain-string path", (model) => {
    expect(cacheBreakpointKey("openrouter", model)).toBeUndefined();
  });

  it.each([
    ["qwen", "qwen-plus"],
    ["openai", "some-model"],
    ["google", "some-model"],
    ["deepseek", "some-model"],
    ["minimax", "some-model"],
    ["kimi", "some-model"],
    ["zai", "some-model"],
    ["openai-codex", "some-model"],
  ])("leaves direct %s on the plain-string path", (provider, model) => {
    expect(cacheBreakpointKey(provider, model)).toBeUndefined();
  });
});
