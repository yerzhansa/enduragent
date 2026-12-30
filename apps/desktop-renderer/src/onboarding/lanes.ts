import type { OnboardingLlmConfiguration, OnboardingLlmProviderConfiguration } from "./bridge";
import type { OnboardingErrorCode } from "./machine";

export const KEYLESS_SETUP_LANES = ["claude-cli", "openai-codex"] as const;

export type SetupLane =
  | (typeof KEYLESS_SETUP_LANES)[number]
  | "openrouter"
  | "api-key"
  | "free-coach";

export type SetupErrorSection = "provider" | "training" | "footer";

export type SetupCommit = "provider" | "training" | null;

export function laneForProvider(provider: string | null | undefined): SetupLane | null {
  if (provider === null || provider === undefined) return null;
  if (provider === "openrouter") return "openrouter";
  if (provider === "enduragent-free") return "free-coach";
  return KEYLESS_SETUP_LANES.find((lane) => lane === provider) ?? "api-key";
}

export function idleAiProvider(input: {
  readonly activeProvider: string | null | undefined;
  readonly activeProviderReady: boolean;
  readonly chatGptReady: boolean;
}): string | null {
  if (
    input.activeProviderReady &&
    input.activeProvider !== null &&
    input.activeProvider !== undefined
  ) {
    return input.activeProvider;
  }
  return input.chatGptReady ? "openai-codex" : null;
}

export function apiKeyProviders(
  configuration: OnboardingLlmConfiguration | null,
): readonly OnboardingLlmProviderConfiguration[] {
  if (configuration === null) return [];
  return configuration.providers.filter(
    (entry) =>
      entry.provider !== "enduragent-free" &&
      !KEYLESS_SETUP_LANES.some((lane) => lane === entry.provider),
  );
}

function offersProvider(
  configuration: OnboardingLlmConfiguration | null,
  provider: string,
): boolean {
  return configuration?.providers.some((entry) => entry.provider === provider) ?? false;
}

export function offeredLanes(
  configuration: OnboardingLlmConfiguration | null,
  freeCoachOffered = false,
): readonly SetupLane[] {
  if (configuration === null) return [];
  const lanes: SetupLane[] = freeCoachOffered ? ["free-coach"] : [];
  if (offersProvider(configuration, "claude-cli")) {
    lanes.push("claude-cli");
  }
  if (offersProvider(configuration, "openai-codex")) lanes.push("openai-codex");
  if (offersProvider(configuration, "openrouter")) lanes.push("openrouter");
  if (apiKeyProviders(configuration).length > 0) lanes.push("api-key");
  return lanes;
}

type SectionRule = SetupErrorSection | "commit";

const ERROR_SECTIONS: Readonly<Record<OnboardingErrorCode, SectionRule>> = {
  "credential-required": "provider",
  "configuration-unavailable": "provider",
  "model-selection-required": "provider",
  "endpoint-invalid": "provider",
  "model-runtime-unavailable": "provider",
  "claude-cli-check-failed": "provider",
  "training-account-mismatch": "training",
  "intervals-sign-in-denied": "training",
  "intervals-sign-in-timed-out": "training",
  "intervals-sign-in-unreachable": "training",
  "intervals-sign-in-failed": "training",
  "intervals-sign-in-rejected": "training",
  "intervals-validation-unavailable": "training",
  "intervals-owner-unavailable": "training",
  "intervals-storage-uncertain": "training",
  "intervals-runtime-unavailable": "training",
  "intervals-saved-not-active": "training",
  "training-data-required": "training",
  "credential-save-failed": "commit",
  "invalid-input": "commit",
  "encryption-unavailable": "commit",
  "unsafe-backend": "commit",
  "storage-failed": "commit",
  "key-folder-unusable": "commit",
  "telegram-folder-unusable": "commit",
  "storage-uncertain": "commit",
  "runtime-unavailable": "commit",
  "credential-status-unavailable": "commit",
  "credential-reenter-required": "commit",
};

export function errorSection(
  code: OnboardingErrorCode | null,
  lastCommit: SetupCommit,
): SetupErrorSection {
  if (code === null) return "footer";
  const rule = ERROR_SECTIONS[code];
  if (rule !== "commit") return rule;
  if (lastCommit === "provider") return "provider";
  if (lastCommit === "training") return "training";
  return "footer";
}
