import { describe, expect, it } from "vitest";
import type { OnboardingLlmConfiguration } from "../src/onboarding/bridge";
import type { ClaudeCliState } from "../src/onboarding/constants";
import {
  apiKeyProviders,
  errorSection,
  idleAiProvider,
  laneForProvider,
  offeredLanes,
  type SetupCommit,
  type SetupErrorSection,
  type SetupLane,
} from "../src/onboarding/lanes";
import {
  createOnboardingState,
  withClaudeCliStatus,
  type OnboardingErrorCode,
  type OnboardingState,
} from "../src/onboarding/machine";

const FULL_CONFIGURATION: OnboardingLlmConfiguration = {
  schemaVersion: 1,
  catalogRevision: 7,
  providers: [
    {
      provider: "anthropic",
      defaultModel: "claude-sonnet-4-6",
      models: [{ value: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" }],
    },
    {
      provider: "openai-codex",
      defaultModel: "gpt-5.5",
      models: [{ value: "gpt-5.5", label: "GPT-5.5" }],
    },
    {
      provider: "claude-cli",
      defaultModel: "sonnet",
      models: [{ value: "sonnet", label: "Claude Sonnet" }],
    },
    {
      provider: "openrouter",
      defaultModel: "deepseek/deepseek-v4-flash",
      models: [{ value: "deepseek/deepseek-v4-flash", label: "DeepSeek V4 Flash" }],
    },
  ],
  active: null,
};

const NO_CLAUDE_CLI: OnboardingLlmConfiguration = {
  ...FULL_CONFIGURATION,
  providers: FULL_CONFIGURATION.providers.filter((entry) => entry.provider !== "claude-cli"),
};

function stateWith(claudeCli: ClaudeCliState | null): OnboardingState {
  const base = createOnboardingState();
  return claudeCli === null ? base : withClaudeCliStatus(base, { state: claudeCli });
}

describe("setup lanes", () => {
  it("maps providers onto the four setup lanes", () => {
    expect(laneForProvider("claude-cli")).toBe("claude-cli");
    expect(laneForProvider("openai-codex")).toBe("openai-codex");
    expect(laneForProvider("anthropic")).toBe("api-key");
    expect(laneForProvider("openrouter")).toBe("openrouter");
    expect(laneForProvider(null)).toBeNull();
    expect(laneForProvider(undefined)).toBeNull();
  });

  it("maps Free Coach onto its own lane, never the API key lane", () => {
    expect(laneForProvider("enduragent-free")).toBe("free-coach");
    const withFreeCoach: OnboardingLlmConfiguration = {
      ...FULL_CONFIGURATION,
      providers: [
        ...FULL_CONFIGURATION.providers,
        {
          provider: "enduragent-free",
          defaultModel: "vendor/model-a",
          models: [{ value: "vendor/model-a", label: "Model A" }],
        },
      ],
    };
    expect(apiKeyProviders(withFreeCoach).map((entry) => entry.provider)).toEqual([
      "anthropic",
      "openrouter",
    ]);
  });

  it("keeps OpenRouter among the providers that take a pasted key", () => {
    expect(apiKeyProviders(FULL_CONFIGURATION).map((entry) => entry.provider)).toEqual([
      "anthropic",
      "openrouter",
    ]);
    expect(apiKeyProviders(null)).toEqual([]);
  });

  it("offers claude-cli whenever the daemon exposes it", () => {
    expect(offeredLanes(FULL_CONFIGURATION)).toEqual([
      "claude-cli",
      "openai-codex",
      "openrouter",
      "api-key",
    ]);
  });

  it("offers nothing when the configuration is unavailable", () => {
    expect(offeredLanes(null)).toEqual([]);
  });

  it("never offers claude-cli when the daemon does not expose it", () => {
    expect(offeredLanes(NO_CLAUDE_CLI)).toEqual(["openai-codex", "openrouter", "api-key"]);
  });

  it("routes every error code to the row that owns it", () => {
    const expected: Readonly<
      Record<OnboardingErrorCode, Readonly<Record<"provider" | "training", SetupErrorSection>>>
    > = {
      "credential-required": { provider: "provider", training: "provider" },
      "configuration-unavailable": { provider: "provider", training: "provider" },
      "model-selection-required": { provider: "provider", training: "provider" },
      "endpoint-invalid": { provider: "provider", training: "provider" },
      "model-runtime-unavailable": { provider: "provider", training: "provider" },
      "claude-cli-check-failed": { provider: "provider", training: "provider" },
      "training-account-mismatch": { provider: "training", training: "training" },
      "intervals-sign-in-denied": { provider: "training", training: "training" },
      "intervals-sign-in-timed-out": { provider: "training", training: "training" },
      "intervals-sign-in-unreachable": { provider: "training", training: "training" },
      "intervals-sign-in-failed": { provider: "training", training: "training" },
      "intervals-sign-in-rejected": { provider: "training", training: "training" },
      "intervals-validation-unavailable": { provider: "training", training: "training" },
      "intervals-owner-unavailable": { provider: "training", training: "training" },
      "intervals-storage-uncertain": { provider: "training", training: "training" },
      "intervals-runtime-unavailable": { provider: "training", training: "training" },
      "intervals-saved-not-active": { provider: "training", training: "training" },
      "training-data-required": { provider: "training", training: "training" },
      "credential-save-failed": { provider: "provider", training: "training" },
      "invalid-input": { provider: "provider", training: "training" },
      "encryption-unavailable": { provider: "provider", training: "training" },
      "unsafe-backend": { provider: "provider", training: "training" },
      "storage-failed": { provider: "provider", training: "training" },
      "storage-uncertain": { provider: "provider", training: "training" },
      "runtime-unavailable": { provider: "provider", training: "training" },
      "credential-status-unavailable": { provider: "provider", training: "training" },
      "credential-reenter-required": { provider: "provider", training: "training" },
    };
    for (const [code, sections] of Object.entries(expected) as ReadonlyArray<
      [OnboardingErrorCode, Readonly<Record<"provider" | "training", SetupErrorSection>>]
    >) {
      expect(errorSection(code, "provider")).toBe(sections.provider);
      expect(errorSection(code, "training")).toBe(sections.training);
    }
  });

  it.each([null, "provider", "training"] as const satisfies readonly SetupCommit[])(
    "keeps the footer as the resting place for no error (%s)",
    (commit) => {
      expect(errorSection(null, commit)).toBe("footer");
    },
  );

  it("falls back to the footer for a credential write with no owning panel", () => {
    expect(errorSection("credential-save-failed", null)).toBe("footer");
  });

  it("uses the active provider as the idle AI row even when draft differs", () => {
    expect(
      idleAiProvider({
        activeProvider: "openai-codex",
        activeProviderReady: true,
        chatGptReady: true,
      }),
    ).toBe("openai-codex");
    expect(
      idleAiProvider({
        activeProvider: "openai-codex",
        activeProviderReady: true,
        chatGptReady: false,
      }),
    ).toBe("openai-codex");
    expect(
      idleAiProvider({
        activeProvider: "anthropic",
        activeProviderReady: true,
        chatGptReady: true,
      }),
    ).toBe("anthropic");
    expect(
      idleAiProvider({
        activeProvider: "claude-cli",
        activeProviderReady: true,
        chatGptReady: false,
      }),
    ).toBe("claude-cli");
  });

  it("falls back to a runtime-ready ChatGPT profile when active is unset or not ready", () => {
    expect(
      idleAiProvider({
        activeProvider: null,
        activeProviderReady: false,
        chatGptReady: true,
      }),
    ).toBe("openai-codex");
    expect(
      idleAiProvider({
        activeProvider: undefined,
        activeProviderReady: false,
        chatGptReady: true,
      }),
    ).toBe("openai-codex");
    expect(
      idleAiProvider({
        activeProvider: "openai-codex",
        activeProviderReady: false,
        chatGptReady: true,
      }),
    ).toBe("openai-codex");
    expect(
      idleAiProvider({
        activeProvider: "openai-codex",
        activeProviderReady: false,
        chatGptReady: false,
      }),
    ).toBeNull();
    expect(
      idleAiProvider({
        activeProvider: "codex-agent",
        activeProviderReady: false,
        chatGptReady: false,
      }),
    ).toBeNull();
    expect(
      idleAiProvider({ activeProvider: null, activeProviderReady: false, chatGptReady: false }),
    ).toBeNull();
  });
});
