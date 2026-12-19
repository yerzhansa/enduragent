import type { FreeCoachEvent } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import {
  emptyFreeCoachRecord,
  freeCoachState,
  startFreeCoachMachine,
  stepFreeCoach,
  type FreeCoachMachine,
  type FreeCoachRuntime,
} from "../src/free-coach/machine.js";
import { TEST_CREDITS_PER_USD } from "./helpers/free-coach-service.js";

const NOW = "1998-03-01T08:00:00.000Z";
const FREE_WITH_KEY: FreeCoachRuntime = { provider: "enduragent-free", keyId: "stored-key-id" };
const FREE_NO_KEY: FreeCoachRuntime = { provider: "enduragent-free", keyId: null };
const OPENROUTER: FreeCoachRuntime = { provider: "openrouter", keyId: null };
const NO_AI: FreeCoachRuntime = { provider: null, keyId: null };

function step(machine: FreeCoachMachine, event: FreeCoachEvent, runtime: FreeCoachRuntime) {
  return stepFreeCoach(machine, { kind: "main", event }, { runtime, now: NOW });
}

function signedInWithKey(): FreeCoachMachine {
  const started = step(
    startFreeCoachMachine(emptyFreeCoachRecord()),
    { kind: "sign-in-started" },
    NO_AI,
  );
  const outcome = {
    status: "granted",
    remainingCredits: 40,
    creditsPerUsd: TEST_CREDITS_PER_USD,
  } as const;
  return step(started.machine, { kind: "sign-in-ended", outcome }, FREE_WITH_KEY).machine;
}

describe("a no-credits sign-in that could not switch", () => {
  it.each([
    ["Free Coach with its key", FREE_WITH_KEY, signedInWithKey(), "connected"],
    [
      "Free Coach without a key",
      FREE_NO_KEY,
      startFreeCoachMachine(emptyFreeCoachRecord()),
      "signed-out",
    ],
    ["another lane", OPENROUTER, startFreeCoachMachine(emptyFreeCoachRecord()), "signed-out"],
    ["no AI", NO_AI, startFreeCoachMachine(emptyFreeCoachRecord()), "signed-out"],
  ] as const)(
    "keeps the state from before with %s and shows the no-credits result",
    (_label, runtime, from, before) => {
      const started = step(from, { kind: "sign-in-started" }, runtime);
      const ended = step(
        started.machine,
        { kind: "sign-in-ended", outcome: { status: "noCreditsUnchanged" } },
        runtime,
      );

      expect(ended.accepted).toBe(true);
      expect(ended.fired).toEqual([]);
      expect(ended.machine.flow).toBeNull();
      expect(ended.machine.lastFailure).toEqual({ kind: "no-credits" });
      expect(ended.machine.record).toEqual({ ...from.record, usedBefore: true });
      expect(freeCoachState(ended.machine, runtime)).toBe(before);
    },
  );

  it("keeps the state from before and asks for a new sign-in when Free Coach could not start", () => {
    const from = signedInWithKey();
    const started = step(from, { kind: "sign-in-started" }, FREE_WITH_KEY);
    const ended = step(
      started.machine,
      { kind: "sign-in-ended", outcome: { status: "not-switched" } },
      FREE_WITH_KEY,
    );

    expect(ended.accepted).toBe(true);
    expect(ended.machine.record).toEqual(from.record);
    expect(ended.machine.lastFailure).toEqual({ kind: "sign-in", reason: "not-switched" });
    expect(freeCoachState(ended.machine, FREE_WITH_KEY)).toBe("connected");
  });
});
