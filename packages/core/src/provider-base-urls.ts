import type { LlmProvider } from "./runtime-config.js";

export const PROVIDER_BASE_URLS = {
  deepseek: "https://api.deepseek.com/v1",
  qwen: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  minimax: "https://api.minimax.io/v1",
  kimi: "https://api.moonshot.ai/v1",
  zai: "https://api.z.ai/api/paas/v4",
  openrouter: "https://openrouter.ai/api/v1",
  "enduragent-free": "https://openrouter.ai/api/v1",
} as const satisfies Partial<Record<LlmProvider, string>>;

const RETIRED_PROVIDER_BASE_URLS = {
  zai: { "https://api.z.ai/api/openai/v1": PROVIDER_BASE_URLS.zai },
} as const satisfies Partial<Record<LlmProvider, Readonly<Record<string, string>>>>;

export function currentBaseUrl(provider: string, baseUrl: string | undefined): string | undefined {
  if (baseUrl === undefined || !Object.hasOwn(RETIRED_PROVIDER_BASE_URLS, provider)) return baseUrl;
  const replacements: Readonly<Record<string, string>> =
    RETIRED_PROVIDER_BASE_URLS[provider as keyof typeof RETIRED_PROVIDER_BASE_URLS];
  const saved = baseUrl.replace(/\/+$/u, "");
  return Object.hasOwn(replacements, saved) ? replacements[saved] : baseUrl;
}
