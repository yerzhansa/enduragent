import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText } from "ai";
import { buildAiSdkModel } from "../src/ai-sdk-model.js";
import type { EngineConfig, EngineLlmProvider } from "../src/host-ports.js";
import { testModelProfiles } from "./helpers/model-profiles.js";

const BASE_URL_VARIABLES = [
  "ANTHROPIC_BASE_URL",
  "OPENAI_BASE_URL",
  "GOOGLE_GENERATIVE_AI_BASE_URL",
  "DEEPSEEK_BASE_URL",
  "ALIBABA_BASE_URL",
  "OPENROUTER_BASE_URL",
];

function requestUrlFor(provider: EngineLlmProvider, model: string): Promise<string> {
  const requested: string[] = [];
  for (const name of BASE_URL_VARIABLES) vi.stubEnv(name, undefined);
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    requested.push(input instanceof Request ? input.url : String(input));
    return Promise.resolve(new Response("{}", { status: 401 }));
  });
  const config = {
    llm: { provider, model, apiKey: "obviously-fake-key" },
  } as EngineConfig;
  const profile = testModelProfiles({
    provider,
    chat: model,
    chatContextWindowTokens: 128_000,
  }).chat;
  return generateText({
    model: buildAiSdkModel(config, profile),
    prompt: "hello",
    maxRetries: 0,
  }).then(
    () => requested[0] ?? "",
    () => requested[0] ?? "",
  );
}

describe("the address each provider's first request goes to when no base URL is set", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each<[EngineLlmProvider, string, string]>([
    ["anthropic", "claude-sonnet-5-5", "https://api.anthropic.com/v1/messages"],
    ["openai", "gpt-6.2-sol", "https://api.openai.com/v1/responses"],
    [
      "google",
      "gemini-4-hydrogen",
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent",
    ],
    ["deepseek", "deepseek-flash", "https://api.deepseek.com/chat/completions"],
    [
      "qwen",
      "qwen4-max",
      "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    ],
    ["minimax", "MiniMax-M3", "https://api.minimax.io/v1/chat/completions"],
    ["kimi", "kimi-k3.1-pro", "https://api.moonshot.ai/v1/chat/completions"],
    ["zai", "glm-5.3", "https://api.z.ai/api/paas/v4/chat/completions"],
    [
      "openrouter",
      "deepseek/deepseek-v4.1-flash-1017",
      "https://openrouter.ai/api/v1/chat/completions",
    ],
    [
      "enduragent-free",
      "deepseek/deepseek-v4.1-flash-1017",
      "https://openrouter.ai/api/v1/chat/completions",
    ],
  ])("%s asks %s at the documented address", async (provider, model, url) => {
    expect(await requestUrlFor(provider, model)).toBe(url);
  });
});
