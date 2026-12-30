import { describe, expect, it } from "vitest";
import { CLAUDE_CLI_STATES } from "../src/onboarding/constants";
import {
  claudeCliIdentityLine,
  credentialRetryable,
} from "../src/onboarding/credential-presentation";
import type { CredentialRuntimeState, CredentialSlotStatus } from "../src/onboarding/machine";

describe("credential status presentation", () => {
  it("offers a retry only for a saved credential whose runtime failed", () => {
    const status = (runtimeState: CredentialRuntimeState): CredentialSlotStatus => ({
      slot: "anthropic",
      state: "configured",
      runtimeState,
    });

    expect(credentialRetryable(status("failed"))).toBe(true);
    expect(credentialRetryable(status("active"))).toBe(false);
    expect(credentialRetryable(status("stored-inactive"))).toBe(false);
    expect(credentialRetryable(status("retired"))).toBe(false);
    expect(credentialRetryable({ ...status("failed"), state: "missing" })).toBe(false);
    expect(credentialRetryable({ ...status("failed"), state: "re-prompt" })).toBe(false);
  });
});

describe("claude subscription status presentation", () => {
  it("renders the signed-in identity with the plan, and never an undefined plan", () => {
    expect(
      claudeCliIdentityLine({ state: "ready", email: "athlete@example.test", plan: "Max" }),
    ).toBe("Signed in as athlete@example.test - Claude Max subscription");
    expect(claudeCliIdentityLine({ state: "ready", email: "athlete@example.test" })).toBe(
      "Signed in as athlete@example.test",
    );
    expect(claudeCliIdentityLine({ state: "ready", plan: "Pro" })).toBe(
      "Signed in - Claude Pro subscription",
    );
    expect(claudeCliIdentityLine({ state: "ready" })).toBe("Signed in");
    expect(claudeCliIdentityLine({ state: "ready", email: "  ", plan: "  " })).toBe("Signed in");
  });

  it("names api-key billing instead of claiming a subscription", () => {
    expect(claudeCliIdentityLine({ state: "ready-api-key", email: "athlete@example.test" })).toBe(
      "Using Anthropic API key billing - usage is charged to your API account.",
    );
  });

  it("withholds an identity for every unready state", () => {
    for (const state of CLAUDE_CLI_STATES) {
      if (state === "ready" || state === "ready-api-key") continue;
      expect(
        claudeCliIdentityLine({ state, email: "athlete@example.test", plan: "Max" }),
      ).toBeNull();
    }
  });
});
