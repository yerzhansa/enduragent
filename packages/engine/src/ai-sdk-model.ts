import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createAlibaba } from "@ai-sdk/alibaba";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { LanguageModel } from "ai";
import type { ResolvedModelProfile } from "@enduragent/coach-contract";
import { FREE_COACH_MAX_OUTPUT_TOKENS } from "./caller-options.js";
import type { EngineConfig } from "./host-ports.js";
import { livenessFetch } from "./stream-liveness.js";

const PROVIDER_BASE_URLS: Record<string, string> = {
  deepseek: "https://api.deepseek.com/v1",
  qwen: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  minimax: "https://api.minimax.io/v1",
  kimi: "https://api.moonshot.ai/v1",
  zai: "https://api.z.ai/api/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

export function openRouterFallbackModels(
  config: EngineConfig,
  profile: ResolvedModelProfile,
): readonly string[] | undefined {
  const models = config.llm.fallbackModels;
  return profile.provider === "openrouter" &&
    profile.model === config.llm.model &&
    models !== undefined &&
    models.length > 0
    ? models
    : undefined;
}

export function fallbackAnswer(
  steps: readonly { readonly response?: { readonly modelId?: unknown } }[],
  primary: string,
  fallbacks: readonly string[],
): string | undefined {
  return steps
    .map((step) => step.response?.modelId)
    .filter(
      (id): id is string => typeof id === "string" && id !== primary && fallbacks.includes(id),
    )
    .at(-1);
}

export function buildAiSdkModel(
  config: EngineConfig,
  profile: ResolvedModelProfile,
): LanguageModel {
  switch (profile.provider) {
    case "anthropic": {
      const anthropic = createAnthropic({ fetch: livenessFetch, apiKey: config.llm.apiKey });
      return anthropic(profile.model);
    }
    case "openai": {
      const openai = createOpenAI({ fetch: livenessFetch, apiKey: config.llm.apiKey });
      return openai(profile.model);
    }
    case "google": {
      const google = createGoogleGenerativeAI({ fetch: livenessFetch, apiKey: config.llm.apiKey });
      return google(profile.model);
    }
    case "deepseek": {
      const deepseek = createDeepSeek({
        fetch: livenessFetch,
        apiKey: config.llm.apiKey,
        baseURL: config.llm.baseUrl,
      });
      return deepseek(profile.model);
    }
    case "qwen": {
      const alibaba = createAlibaba({
        fetch: livenessFetch,
        apiKey: config.llm.apiKey,
        baseURL: config.llm.baseUrl,
      });
      return alibaba(profile.model);
    }
    case "minimax": {
      const minimax = createOpenAICompatible({
        fetch: livenessFetch,
        name: "minimax",
        apiKey: config.llm.apiKey,
        baseURL: config.llm.baseUrl ?? PROVIDER_BASE_URLS.minimax,
      });
      return minimax(profile.model);
    }
    case "kimi": {
      const moonshot = createOpenAICompatible({
        fetch: livenessFetch,
        name: "moonshot",
        apiKey: config.llm.apiKey,
        baseURL: config.llm.baseUrl ?? PROVIDER_BASE_URLS.kimi,
      });
      return moonshot(profile.model);
    }
    case "zai": {
      const zai = createOpenAICompatible({
        fetch: livenessFetch,
        name: "zai",
        apiKey: config.llm.apiKey,
        baseURL: config.llm.baseUrl ?? PROVIDER_BASE_URLS.zai,
      });
      return zai(profile.model);
    }
    case "openrouter": {
      const openrouter = createOpenRouter({
        fetch: livenessFetch,
        apiKey: config.llm.apiKey,
        baseURL: config.llm.baseUrl,
      });
      const models = openRouterFallbackModels(config, profile);
      return openrouter.chat(profile.model, {
        usage: { include: true },
        ...(models === undefined ? {} : { models: [...models] }),
      });
    }
    case "enduragent-free": {
      const openrouter = createOpenRouter({
        fetch: livenessFetch,
        apiKey: config.llm.apiKey,
        baseURL: config.llm.baseUrl,
      });
      return openrouter.chat(profile.model, {
        usage: { include: true },
        maxTokens: FREE_COACH_MAX_OUTPUT_TOKENS,
        provider: { zdr: true, data_collection: "deny", sort: "price" },
      });
    }
    case "openai-codex":
      throw new Error("openai-codex is handled via the bridge, not AI SDK");
    case "claude-cli":
      throw new Error("claude-cli is handled via the bridge, not AI SDK");
    case "codex-agent":
      throw new Error("codex-agent is handled via the bridge, not AI SDK");
  }
}
