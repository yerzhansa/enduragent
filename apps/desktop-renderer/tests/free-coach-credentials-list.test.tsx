import type { RuntimeConfigSnapshot } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { DESKTOP_CREDENTIAL_SLOTS } from "../src/onboarding/constants";
import { entriesFrom, PROVIDER_NAMES } from "../src/settings/credential-entries";
import { desktopCredentialId } from "../src/ui/settings/CredentialsSection";

function runtime(provider: RuntimeConfigSnapshot["llm"]["provider"]): RuntimeConfigSnapshot {
  return {
    schemaVersion: 3,
    llm: { provider, model: "synthetic/free-model", credential_configured: true },
    intervals: {
      athlete_id: "synthetic-athlete",
      credential_configured: false,
      managedByEnvironment: { athleteId: false },
    },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
      managedByEnvironment: {
        historyTokenBudgetRatio: false,
        idleMinutes: false,
        dailyResetHour: false,
        resetArchiveRetentionDays: false,
        timezone: false,
      },
    },
  };
}

describe("Free Coach in the Settings credentials list", () => {
  it("knows the Free Coach slot and gives it a name", () => {
    expect(DESKTOP_CREDENTIAL_SLOTS).toContain("enduragent-free");
    expect(PROVIDER_NAMES["enduragent-free"]).toBe("Free Coach");
  });

  it("leaves the stored and active Free Coach slot out of the list", () => {
    const entries = entriesFrom(
      [
        { slot: "enduragent-free", state: "configured", runtimeState: "active" },
        { slot: "openrouter", state: "configured", runtimeState: "stored-inactive" },
      ],
      { state: "absent", runtimeReady: false },
      runtime("enduragent-free"),
    );

    expect(entries.map((entry) => entry.credential)).toEqual(["openrouter"]);
  });

  it("offers no delete button for the Free Coach slot", () => {
    expect(desktopCredentialId("enduragent-free")).toBeNull();
    expect(desktopCredentialId("openrouter")).toBe("openrouter");
  });
});
