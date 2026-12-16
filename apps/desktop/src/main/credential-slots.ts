export const DESKTOP_CREDENTIAL_SLOTS = [
  "anthropic",
  "openrouter",
  "openai",
  "google",
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "intervals-icu",
  "enduragent-free",
] as const;

export type DesktopCredentialSlot = (typeof DESKTOP_CREDENTIAL_SLOTS)[number];
