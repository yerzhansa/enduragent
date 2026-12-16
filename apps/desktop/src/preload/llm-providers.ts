export const LLM_PROVIDER_ORDER = [
  "anthropic",
  "openai",
  "google",
  "openai-codex",
  "claude-cli",
  "codex-agent",
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "openrouter",
  "enduragent-free",
] as const;
export const LLM_PROVIDERS = new Set<string>(LLM_PROVIDER_ORDER);
export const OFF_CATALOGUE_LLM_PROVIDERS = new Set<string>(["codex-agent", "enduragent-free"]);
export const LLM_CATALOGUE_PROVIDER_ORDER = LLM_PROVIDER_ORDER.filter(
  (provider) => !OFF_CATALOGUE_LLM_PROVIDERS.has(provider),
);
