import {
  FREE_COACH_SIGN_IN_LINE_CREDITS,
  type FreeCoachEvent,
  type FreeCoachSignInOutcome,
} from "@enduragent/coach-contract";
import { withAcceptedOpenRouterFreeRoute } from "@enduragent/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  emptyFreeCoachRecord,
  freeCoachBlockedHold,
  freeCoachState,
  freeCoachView,
  startFreeCoachMachine,
  stepFreeCoach,
  type FreeCoachInput,
  type FreeCoachMachine,
  type FreeCoachRuntime,
  type FreeCoachUsageEvent,
} from "../src/free-coach/machine.js";
import {
  TEST_CREDITS_PER_USD,
  TEST_STARTER_CREDITS,
  usdFor,
} from "./helpers/free-coach-service.js";

const LINE = FREE_COACH_SIGN_IN_LINE_CREDITS;
const NOW = "1998-03-01T08:00:00.000Z";
const KEY = "stored-key-id";
const OLD_KEY = "earlier-key-id";
const FREE_WITH_KEY: FreeCoachRuntime = { provider: "enduragent-free", keyId: KEY };
const FREE_NO_KEY: FreeCoachRuntime = { provider: "enduragent-free", keyId: null };
const OPENROUTER: FreeCoachRuntime = { provider: "openrouter", keyId: null };
const NO_AI: FreeCoachRuntime = { provider: null, keyId: null };

const main = (event: FreeCoachEvent): FreeCoachInput => ({ kind: "main", event });
const ended = (outcome: FreeCoachSignInOutcome): FreeCoachInput =>
  main({ kind: "sign-in-ended", outcome });
const granted = (remainingCredits: number): FreeCoachInput =>
  ended({ status: "granted", remainingCredits, creditsPerUsd: TEST_CREDITS_PER_USD });
const rotated = (remainingCredits: number): FreeCoachInput =>
  ended({ status: "rotated", remainingCredits, creditsPerUsd: TEST_CREDITS_PER_USD });
const read = (credits: number, startedAt = NOW, keyId = KEY): FreeCoachInput => ({
  kind: "balance",
  read: { kind: "credits", credits },
  startedAt,
  keyId,
});
const failedRead: FreeCoachInput = {
  kind: "balance",
  read: { kind: "failed" },
  startedAt: NOW,
  keyId: KEY,
};
const refusedRead: FreeCoachInput = {
  kind: "balance",
  read: { kind: "refused" },
  startedAt: NOW,
  keyId: KEY,
};
const check = (
  result: { kind: "credits"; credits: number } | { kind: "failed" } | { kind: "refused" },
  threshold = LINE,
  keyId = KEY,
): FreeCoachInput => ({ kind: "credit-check", read: result, threshold, keyId });
const refusedTurn = (keyId = KEY): FreeCoachInput => ({ kind: "turn-refused", keyId });
const SIGN_IN_STARTED = main({ kind: "sign-in-started" });
const DELETE_STARTED = main({ kind: "delete-started" });

interface Run {
  machine: FreeCoachMachine;
  fired: FreeCoachUsageEvent[];
  accepted: boolean[];
}

function begin(machine = startFreeCoachMachine(emptyFreeCoachRecord())): Run {
  return { machine, fired: [], accepted: [] };
}

function apply(run: Run, input: FreeCoachInput, runtime: FreeCoachRuntime, now = NOW): Run {
  const step = stepFreeCoach(run.machine, input, { runtime, now });
  return {
    machine: step.machine,
    fired: [...run.fired, ...step.fired],
    accepted: [...run.accepted, step.accepted],
  };
}

function through(
  steps: readonly (readonly [FreeCoachInput, FreeCoachRuntime])[],
  from = begin(),
): Run {
  return steps.reduce((run, [input, runtime]) => apply(run, input, runtime), from);
}

const state = (run: Run, runtime: FreeCoachRuntime) => freeCoachState(run.machine, runtime);

function connected(credits = 40): Run {
  return through([
    [SIGN_IN_STARTED, NO_AI],
    [granted(credits), FREE_WITH_KEY],
  ]);
}

function outOfCreditsWithoutKey(): Run {
  return through([
    [SIGN_IN_STARTED, NO_AI],
    [ended({ status: "noCredits" }), FREE_NO_KEY],
  ]);
}

describe("signing in", () => {
  it("goes to Connected, Low or Out of credits by the credits a grant leaves", () => {
    expect(state(connected(40), FREE_WITH_KEY)).toBe("connected");
    expect(state(connected(8), FREE_WITH_KEY)).toBe("low");
    expect(state(connected(2), FREE_WITH_KEY)).toBe("out-of-credits");
    expect(connected(8).fired).toEqual(["free_credits_low"]);
    expect(connected(2).fired).toEqual(["free_credits_exhausted"]);
    expect(connected(40).machine.record.usedBefore).toBe(true);
  });

  it("runs only one sign-in or delete at a time (CL-007)", () => {
    const signingIn = through([[SIGN_IN_STARTED, NO_AI]]);
    const second = apply(signingIn, SIGN_IN_STARTED, NO_AI);
    expect(second.accepted.at(-1)).toBe(false);
    expect(apply(signingIn, DELETE_STARTED, NO_AI).accepted.at(-1)).toBe(false);
    const deleting = through([[DELETE_STARTED, FREE_WITH_KEY]], connected());
    expect(state(deleting, FREE_WITH_KEY)).toBe("deleting");
    expect(apply(deleting, SIGN_IN_STARTED, FREE_WITH_KEY).accepted.at(-1)).toBe(false);
  });

  it.each(["canceled", "not-finished", "failed", "rate-limited", "unavailable"] as const)(
    "goes back to the state from before on %s",
    (status) => {
      const before = through([[failedRead, FREE_WITH_KEY]], connected(1));
      const outBefore = through(
        [
          [read(0), FREE_WITH_KEY],
          [SIGN_IN_STARTED, FREE_WITH_KEY],
          [ended({ status }), FREE_WITH_KEY],
        ],
        before,
      );
      expect(state(outBefore, FREE_WITH_KEY)).toBe("out-of-credits");
      expect(outBefore.machine.flow).toBeNull();
      const reason = status === "canceled" ? null : { kind: "sign-in", reason: status };
      expect(outBefore.machine.lastFailure).toEqual(reason);
    },
  );

  it("keeps the state from before and the vault's refusal when the key was not saved", () => {
    const before = through([[failedRead, FREE_WITH_KEY]], connected(1));
    const outBefore = through(
      [
        [read(0), FREE_WITH_KEY],
        [SIGN_IN_STARTED, FREE_WITH_KEY],
        [ended({ status: "not-saved", refusal: "encryption-unavailable" }), FREE_WITH_KEY],
      ],
      before,
    );
    expect(state(outBefore, FREE_WITH_KEY)).toBe("out-of-credits");
    expect(outBefore.machine.flow).toBeNull();
    expect(outBefore.machine.lastFailure).toEqual({
      kind: "sign-in",
      reason: "not-saved",
      refusal: "encryption-unavailable",
    });
  });

  it("keeps the state on a 429 or 503 and the old key on a lost answer (CL-008)", () => {
    const start = connected(30);
    const otherDevice = apply(start, refusedTurn(), FREE_WITH_KEY);
    for (const status of ["rate-limited", "unavailable"] as const) {
      const after = through(
        [
          [SIGN_IN_STARTED, FREE_WITH_KEY],
          [ended({ status }), FREE_WITH_KEY],
        ],
        otherDevice,
      );
      expect(state(after, FREE_WITH_KEY)).toBe("other-device");
      expect(after.machine.record).toEqual(otherDevice.machine.record);
    }
    const kept = through(
      [
        [read(25), FREE_WITH_KEY],
        [refusedTurn(), FREE_WITH_KEY],
      ],
      start,
    );
    expect(state(kept, FREE_WITH_KEY)).toBe("other-device");
  });

  it("goes back to Paused when a sign-in from Paused fails or is canceled (CL-003)", () => {
    const paused = through([
      [SIGN_IN_STARTED, NO_AI],
      [ended({ status: "paused" }), NO_AI],
    ]);
    expect(state(paused, NO_AI)).toBe("paused");
    for (const status of ["canceled", "failed", "not-finished"] as const) {
      const after = through(
        [
          [SIGN_IN_STARTED, NO_AI],
          [ended({ status }), NO_AI],
        ],
        paused,
      );
      expect(state(after, NO_AI)).toBe("paused");
    }
  });

  it("leaves Paused for Signed out when another AI connects", () => {
    const paused = through([
      [SIGN_IN_STARTED, NO_AI],
      [ended({ status: "paused" }), NO_AI],
      [main({ kind: "switch-committed" }), OPENROUTER],
    ]);
    expect(state(paused, OPENROUTER)).toBe("signed-out");
  });

  it("keeps Free Coach selected with no key, out of credits, on noCredits", () => {
    const out = outOfCreditsWithoutKey();
    expect(state(out, FREE_NO_KEY)).toBe("out-of-credits");
    expect(out.fired).toEqual(["free_credits_exhausted"]);
    const view = freeCoachView(out.machine, FREE_NO_KEY, null);
    expect(view).toMatchObject({ selected: true, keyStored: false, credits: 0 });
  });

  it("keeps a working lane on noCreditsKept and fires nothing (CL-009)", () => {
    const kept = through([
      [SIGN_IN_STARTED, OPENROUTER],
      [ended({ status: "noCreditsKept" }), OPENROUTER],
    ]);
    expect(state(kept, OPENROUTER)).toBe("signed-out");
    expect(kept.fired).toEqual([]);
    expect(kept.machine.record.usedBefore).toBe(true);
    expect(kept.machine.lastFailure).toEqual({ kind: "no-credits" });
    expect(freeCoachView(kept.machine, OPENROUTER, null).selected).toBe(false);
  });

  it("ignores noCreditsKept while Free Coach is selected, and noCredits while another lane is", () => {
    const keptWhileFree = through(
      [
        [SIGN_IN_STARTED, FREE_WITH_KEY],
        [ended({ status: "noCreditsKept" }), FREE_WITH_KEY],
      ],
      connected(30),
    );
    expect(keptWhileFree.accepted.at(-1)).toBe(false);
    expect(keptWhileFree.machine.record.usedBefore).toBe(true);
    expect(state(keptWhileFree, FREE_WITH_KEY)).toBe("connected");
    const noCreditsWhileOther = through([
      [SIGN_IN_STARTED, OPENROUTER],
      [ended({ status: "noCredits" }), OPENROUTER],
    ]);
    expect(noCreditsWhileOther.accepted.at(-1)).toBe(false);
    expect(noCreditsWhileOther.machine.record).toEqual(emptyFreeCoachRecord());
  });

  it("ends a sign-in or delete whose end event fails its claim, so the next one can start", () => {
    const signIn = through([
      [SIGN_IN_STARTED, OPENROUTER],
      [granted(40), OPENROUTER],
    ]);
    expect(signIn.accepted.at(-1)).toBe(false);
    expect(signIn.machine.flow).toBeNull();
    expect(apply(signIn, SIGN_IN_STARTED, OPENROUTER).accepted.at(-1)).toBe(true);
    const deleting = through(
      [
        [DELETE_STARTED, FREE_WITH_KEY],
        [main({ kind: "delete-ended", outcome: "erased" }), FREE_WITH_KEY],
      ],
      connected(),
    );
    expect(deleting.accepted.at(-1)).toBe(false);
    expect(deleting.machine.flow).toBeNull();
    expect(state(deleting, FREE_WITH_KEY)).toBe("connected");
  });

  it("sends a thin rotated to Out of credits with its key, never to Low (CL-005)", () => {
    const thin = through(
      [
        [SIGN_IN_STARTED, FREE_WITH_KEY],
        [rotated(2), FREE_WITH_KEY],
      ],
      through([[refusedTurn(), FREE_WITH_KEY]], connected(30)),
    );
    expect(state(thin, FREE_WITH_KEY)).toBe("out-of-credits");
    expect(thin.fired).toEqual(["free_credits_exhausted"]);
    expect(thin.machine.record.confirmedOut).toEqual({ threshold: LINE });
  });

  it("keeps a working OpenRouter lane on a thin rotated and stores no key (CL-010)", () => {
    const kept = through([
      [SIGN_IN_STARTED, OPENROUTER],
      [rotated(1), OPENROUTER],
    ]);
    expect(kept.accepted.at(-1)).toBe(true);
    expect(state(kept, OPENROUTER)).toBe("signed-out");
    expect(kept.fired).toEqual([]);
    expect(kept.machine.lastFailure).toEqual({ kind: "no-credits" });
    expect(kept.machine.record.usedBefore).toBe(true);
    expect(freeCoachView(kept.machine, OPENROUTER, null)).toMatchObject({
      selected: false,
      keyStored: false,
    });
    const selected = through([
      [SIGN_IN_STARTED, FREE_NO_KEY],
      [rotated(1), FREE_WITH_KEY],
    ]);
    expect(state(selected, FREE_WITH_KEY)).toBe("out-of-credits");
    expect(freeCoachView(selected.machine, FREE_WITH_KEY, null).keyStored).toBe(true);
  });

  it("ignores a rotated above the line while another lane is selected", () => {
    const ignored = through([
      [SIGN_IN_STARTED, OPENROUTER],
      [rotated(30), OPENROUTER],
    ]);
    expect(ignored.accepted.at(-1)).toBe(false);
    expect(ignored.machine.record).toEqual(emptyFreeCoachRecord());
  });
});

describe("the markers", () => {
  it("are reset only by granted; rotated, sign out, switch and erase keep them", () => {
    const low = connected(8);
    expect(low.machine.record.markers).toEqual({ low: true, exhausted: false });
    const signedOut = apply(low, main({ kind: "signed-out" }), FREE_NO_KEY);
    expect(signedOut.machine.record.markers).toEqual({ low: true, exhausted: false });
    const rotatedLow = through(
      [
        [SIGN_IN_STARTED, FREE_NO_KEY],
        [rotated(7), FREE_WITH_KEY],
      ],
      signedOut,
    );
    expect(rotatedLow.fired).toEqual(["free_credits_low"]);
    const erased = through(
      [
        [DELETE_STARTED, FREE_WITH_KEY],
        [main({ kind: "delete-ended", outcome: "erased" }), FREE_NO_KEY],
      ],
      rotatedLow,
    );
    expect(erased.machine.record.markers).toEqual({ low: true, exhausted: false });
    expect(erased.machine.record.usedBefore).toBe(false);
    const regranted = apply(erased, granted(5), FREE_WITH_KEY);
    expect(regranted.machine.record.markers).toEqual({ low: true, exhausted: false });
    expect(regranted.fired.slice(rotatedLow.fired.length)).toEqual(["free_credits_low"]);
  });

  it("send no second exhausted event for a noCredits sign-in after an erase (CL-006)", () => {
    const out = through(
      [
        [read(0), FREE_WITH_KEY],
        [DELETE_STARTED, FREE_WITH_KEY],
        [main({ kind: "delete-ended", outcome: "erased" }), FREE_NO_KEY],
        [SIGN_IN_STARTED, FREE_NO_KEY],
        [ended({ status: "noCredits" }), FREE_NO_KEY],
      ],
      connected(30),
    );
    expect(out.fired).toEqual(["free_credits_exhausted"]);
    expect(state(out, FREE_NO_KEY)).toBe("out-of-credits");
  });
});

describe("balance reads", () => {
  it("count exactly 10 credits as Low and 11 as Connected (FR-042)", () => {
    expect(state(connected(11), FREE_WITH_KEY)).toBe("connected");
    expect(state(connected(10), FREE_WITH_KEY)).toBe("low");
    const ten = apply(connected(40), read(10), FREE_WITH_KEY);
    expect(state(ten, FREE_WITH_KEY)).toBe("low");
    expect(ten.fired).toEqual(["free_credits_low"]);
    const eleven = apply(connected(40), read(11), FREE_WITH_KEY);
    expect(state(eleven, FREE_WITH_KEY)).toBe("connected");
    expect(eleven.fired).toEqual([]);
  });

  it("move Connected straight to Out of credits on a 0 read (CL-002)", () => {
    const out = apply(connected(40), read(0), FREE_WITH_KEY);
    expect(state(out, FREE_WITH_KEY)).toBe("out-of-credits");
    expect(out.fired).toEqual(["free_credits_exhausted"]);
  });

  it("keep Out of credits at or below the line, with no low event (CL-004)", () => {
    const out = apply(connected(40), read(0), FREE_WITH_KEY);
    for (const credits of [1, 2]) {
      const after = apply(out, read(credits), FREE_WITH_KEY);
      expect(state(after, FREE_WITH_KEY)).toBe("out-of-credits");
      expect(after.fired).toEqual(["free_credits_exhausted"]);
    }
  });

  it("leave Out of credits only above the threshold that confirmed it", () => {
    const confirmed = through(
      [
        [read(3), FREE_WITH_KEY],
        [check({ kind: "credits", credits: 3 }, 4), FREE_WITH_KEY],
      ],
      connected(40),
    );
    expect(state(confirmed, FREE_WITH_KEY)).toBe("out-of-credits");
    expect(state(apply(confirmed, read(3), FREE_WITH_KEY), FREE_WITH_KEY)).toBe("out-of-credits");
    const low = apply(confirmed, read(5), FREE_WITH_KEY);
    expect(state(low, FREE_WITH_KEY)).toBe("low");
  });

  it("clear the confirmed threshold on granted and on a rotated above the line (P3-8)", () => {
    const confirmed = apply(
      connected(40),
      check({ kind: "credits", credits: 3 }, 4),
      FREE_WITH_KEY,
    );
    const regranted = through(
      [
        [SIGN_IN_STARTED, FREE_WITH_KEY],
        [granted(40), FREE_WITH_KEY],
        [read(3), FREE_WITH_KEY],
      ],
      confirmed,
    );
    expect(state(regranted, FREE_WITH_KEY)).toBe("low");
    const topped = through(
      [
        [SIGN_IN_STARTED, FREE_WITH_KEY],
        [rotated(30), FREE_WITH_KEY],
      ],
      confirmed,
    );
    expect(topped.machine.record.confirmedOut).toBeNull();
  });

  it("move Out of credits to another device on a 401 read", () => {
    const out = apply(connected(40), read(0), FREE_WITH_KEY);
    expect(state(apply(out, refusedRead, FREE_WITH_KEY), FREE_WITH_KEY)).toBe("other-device");
  });

  it("drop a read, key read or 401 for a key this computer no longer stores", () => {
    const start = connected(30);
    const late: readonly FreeCoachInput[] = [
      { kind: "balance", read: { kind: "refused" }, startedAt: NOW, keyId: OLD_KEY },
      read(0, NOW, OLD_KEY),
      check({ kind: "credits", credits: 1 }, LINE, OLD_KEY),
      check({ kind: "refused" }, LINE, OLD_KEY),
      refusedTurn(OLD_KEY),
    ];
    for (const input of late) {
      const after = apply(start, input, FREE_WITH_KEY);
      expect(after.accepted.at(-1)).toBe(false);
      expect(after.machine).toEqual(start.machine);
      expect(state(after, FREE_WITH_KEY)).toBe("connected");
    }
    expect(state(apply(start, refusedTurn(), FREE_WITH_KEY), FREE_WITH_KEY)).toBe("other-device");
  });

  it("never leave another device on a read or reply that lands after the 401 (CL-019)", () => {
    const moved = apply(connected(40), refusedTurn(), FREE_WITH_KEY);
    expect(state(moved, FREE_WITH_KEY)).toBe("other-device");
    const late: readonly FreeCoachInput[] = [
      read(30),
      read(5),
      read(0),
      check({ kind: "credits", credits: 30 }),
      check({ kind: "credits", credits: 5 }),
      check({ kind: "credits", credits: LINE }),
      { kind: "reply", costUsd: usdFor(1) },
    ];
    for (const input of late) {
      const after = apply(moved, input, FREE_WITH_KEY);
      expect(state(after, FREE_WITH_KEY)).toBe("other-device");
      expect(freeCoachBlockedHold(after.machine, FREE_WITH_KEY)).toBe("auth");
      expect(after.fired).toEqual([]);
    }
    const signedIn = through(
      [
        [SIGN_IN_STARTED, FREE_WITH_KEY],
        [rotated(30), FREE_WITH_KEY],
      ],
      moved,
    );
    expect(state(signedIn, FREE_WITH_KEY)).toBe("connected");
  });

  it("keep the balance and mark it stale on a failed read", () => {
    const low = connected(8);
    const after = apply(low, failedRead, FREE_WITH_KEY);
    expect(after.machine.record.balance?.credits).toBe(8);
    expect(after.machine.record.stale).toBe(true);
    expect(state(after, FREE_WITH_KEY)).toBe("low");
  });

  it("keep the lower balance when a reply ended after the read started", () => {
    const start = connected(30);
    const replied = apply(
      start,
      { kind: "reply", costUsd: usdFor(5) },
      FREE_WITH_KEY,
      "1998-03-01T08:00:05.000Z",
    );
    expect(replied.machine.record.balance?.credits).toBe(25);
    const raced = apply(replied, read(28, "1998-03-01T08:00:01.000Z"), FREE_WITH_KEY);
    expect(raced.machine.record.balance?.credits).toBe(25);
    const later = apply(raced, read(28, "1998-03-01T08:00:09.000Z"), FREE_WITH_KEY);
    expect(later.machine.record.balance?.credits).toBe(28);
  });
});

describe("turn failures", () => {
  it("never lead to another device from a credit check, also when its read is refused (CL-001)", () => {
    const start = connected(30);
    const refused = apply(start, check({ kind: "refused" }), FREE_WITH_KEY);
    expect(state(refused, FREE_WITH_KEY)).toBe("connected");
    expect(refused.machine.record.stale).toBe(true);
    expect(state(apply(refused, refusedRead, FREE_WITH_KEY), FREE_WITH_KEY)).toBe("other-device");
  });

  it("confirm Out of credits only at or under the threshold", () => {
    const start = connected(30);
    expect(
      state(apply(start, check({ kind: "credits", credits: 30 }), FREE_WITH_KEY), FREE_WITH_KEY),
    ).toBe("connected");
    expect(state(apply(start, check({ kind: "failed" }), FREE_WITH_KEY), FREE_WITH_KEY)).toBe(
      "connected",
    );
    const out = apply(start, check({ kind: "credits", credits: 1 }), FREE_WITH_KEY);
    expect(state(out, FREE_WITH_KEY)).toBe("out-of-credits");
    expect(out.fired).toEqual(["free_credits_exhausted"]);
  });

  it("hold the next message at a known 0 balance and on another device, only while Free Coach is selected", () => {
    const empty = apply(connected(30), read(0), FREE_WITH_KEY);
    expect(freeCoachBlockedHold(empty.machine, FREE_WITH_KEY)).toBe("billing");
    expect(freeCoachBlockedHold(empty.machine, OPENROUTER)).toBeNull();
    const moved = apply(connected(30), refusedTurn(), FREE_WITH_KEY);
    expect(freeCoachBlockedHold(moved.machine, FREE_WITH_KEY)).toBe("auth");
    const thin = apply(connected(30), check({ kind: "credits", credits: 2 }), FREE_WITH_KEY);
    expect(freeCoachBlockedHold(thin.machine, FREE_WITH_KEY)).toBeNull();
    expect(freeCoachBlockedHold(connected(30).machine, FREE_WITH_KEY)).toBeNull();
  });
});

describe("leaving Free Coach", () => {
  it("goes from a keyless Out of credits to Signed out on switch-committed (P1-3)", () => {
    const switched = apply(
      outOfCreditsWithoutKey(),
      main({ kind: "switch-committed" }),
      OPENROUTER,
    );
    const { record } = switched.machine;
    expect(state(switched, OPENROUTER)).toBe("signed-out");
    expect(record).toMatchObject({
      balance: null,
      stale: false,
      confirmedOut: null,
      otherDevice: false,
      selectedWithoutKey: false,
      markers: { low: false, exhausted: true },
    });
    expect(freeCoachView(switched.machine, OPENROUTER, null).selected).toBe(false);
    expect(freeCoachBlockedHold(switched.machine, OPENROUTER)).toBeNull();
  });

  it("passes an erase from Privacy while OpenRouter is selected and goes to Signed out (CL-014)", () => {
    const usedOnce = through(
      [
        [main({ kind: "switch-committed" }), OPENROUTER],
        [DELETE_STARTED, OPENROUTER],
      ],
      connected(8),
    );
    expect(usedOnce.machine.flow).toEqual({ kind: "delete", phase: "google-for-erase" });
    const erased = apply(usedOnce, main({ kind: "delete-ended", outcome: "erased" }), OPENROUTER);
    expect(erased.accepted.at(-1)).toBe(true);
    expect(state(erased, OPENROUTER)).toBe("signed-out");
    expect(erased.machine.record.usedBefore).toBe(false);
    expect(erased.machine.record.markers).toEqual({ low: true, exhausted: false });
    expect(freeCoachView(erased.machine, OPENROUTER, null).selected).toBe(false);
    const restarted = startFreeCoachMachine(erased.machine.record);
    expect(freeCoachView(restarted, OPENROUTER, null)).toMatchObject({
      state: "signed-out",
      usedBefore: false,
      selected: false,
    });
  });

  it("ignores a main event whose claim the runtime contradicts (P2-9)", () => {
    const start = connected(30);
    const cases: [FreeCoachInput, FreeCoachRuntime][] = [
      [granted(40), FREE_NO_KEY],
      [main({ kind: "switch-committed" }), FREE_WITH_KEY],
      [main({ kind: "delete-ended", outcome: "erased" }), FREE_WITH_KEY],
      [main({ kind: "signed-out" }), FREE_WITH_KEY],
      [main({ kind: "key-lost" }), FREE_WITH_KEY],
      [ended({ status: "noCredits" }), FREE_WITH_KEY],
    ];
    for (const [input, runtime] of cases) {
      const after = apply(start, input, runtime);
      expect(after.accepted.at(-1), JSON.stringify(input)).toBe(false);
      expect(after.machine.record).toEqual(start.machine.record);
      expect(after.fired).toEqual(start.fired);
    }
  });

  it("leaves a connected athlete as they are when the catalog says paused", () => {
    const start = connected(30);
    const after = apply(
      start,
      main({
        kind: "catalog",
        model: "vendor/catalog-model",
        creditsPerUsd: TEST_CREDITS_PER_USD,
        starterCredits: TEST_STARTER_CREDITS,
        freeGrants: "paused",
        creditsOrigin: null,
      }),
      FREE_WITH_KEY,
    );
    expect(state(after, FREE_WITH_KEY)).toBe("connected");
    expect(after.machine.record.catalog).toEqual({
      model: "vendor/catalog-model",
      starterCredits: TEST_STARTER_CREDITS,
      freeGrants: "paused",
    });
  });

  it("keeps a failed or canceled switch on Free Coach, since main sends nothing then", () => {
    const start = connected(30);
    const after = through(
      [
        [
          main({
            kind: "catalog",
            model: "vendor/m",
            creditsPerUsd: TEST_CREDITS_PER_USD,
            starterCredits: TEST_STARTER_CREDITS,
            freeGrants: "open",
            creditsOrigin: null,
          }),
          FREE_WITH_KEY,
        ],
        [main({ kind: "focus" }), FREE_WITH_KEY],
      ],
      start,
    );
    expect(state(after, FREE_WITH_KEY)).toBe("connected");
  });

  it("never routes Free Coach to the shared free model", () => {
    const llm = { provider: "enduragent-free", model: "vendor/catalog-model" };
    expect(withAcceptedOpenRouterFreeRoute(llm)).toBe(llm);
  });
});

const runtimes = fc.constantFrom(FREE_WITH_KEY, FREE_NO_KEY, OPENROUTER, NO_AI);
const credits = fc.integer({ min: 0, max: 60 });
const keyIds = fc.constantFrom(KEY, OLD_KEY);
const outcomes: fc.Arbitrary<FreeCoachSignInOutcome> = fc.oneof(
  fc.record({
    status: fc.constantFrom("granted" as const, "rotated" as const),
    remainingCredits: credits,
    creditsPerUsd: fc.constant(TEST_CREDITS_PER_USD),
  }),
  fc.record({
    status: fc.constantFrom(
      "noCredits" as const,
      "noCreditsKept" as const,
      "noCreditsUnchanged" as const,
      "paused" as const,
      "canceled" as const,
      "not-finished" as const,
      "not-switched" as const,
      "failed" as const,
      "rate-limited" as const,
      "unavailable" as const,
    ),
  }),
);
const readResults = fc.oneof(
  credits.map((value) => ({ kind: "credits" as const, credits: value })),
  fc.constant({ kind: "failed" as const }),
  fc.constant({ kind: "refused" as const }),
);
const inputs: fc.Arbitrary<FreeCoachInput> = fc.oneof(
  fc.constant(SIGN_IN_STARTED),
  outcomes.map(ended),
  fc.constant(DELETE_STARTED),
  fc
    .constantFrom("erased" as const, "failed" as const, "canceled" as const)
    .map((outcome) => main({ kind: "delete-ended", outcome })),
  fc
    .constantFrom("switch-committed" as const, "signed-out" as const, "key-lost" as const)
    .map((kind) => main({ kind })),
  fc
    .tuple(readResults, keyIds)
    .map(([result, keyId]) => ({ kind: "balance" as const, read: result, startedAt: NOW, keyId })),
  fc.tuple(readResults, keyIds).map(([result, keyId]) => check(result, 4, keyId)),
  keyIds.map(refusedTurn),
  fc
    .double({ min: 0, max: usdFor(60), noNaN: true })
    .map((costUsd) => ({ kind: "reply" as const, costUsd })),
);

describe("random event sequences", () => {
  it("keep every rule of the state machine", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(inputs, runtimes), { maxLength: 40 }), (steps) => {
        let run = begin();
        let firedSinceGrant = { free_credits_low: 0, free_credits_exhausted: 0 };
        for (const [input, runtime] of steps) {
          const before = run;
          const beforeState = freeCoachState(before.machine, runtime);
          run = apply(run, input, runtime);
          const accepted = run.accepted.at(-1) === true;
          const after = freeCoachState(run.machine, runtime);
          const fired = run.fired.slice(before.fired.length);
          if (accepted && input.kind === "main" && input.event.kind === "sign-in-ended") {
            if (input.event.outcome.status === "granted") {
              firedSinceGrant = { free_credits_low: 0, free_credits_exhausted: 0 };
            }
          }
          for (const event of fired) firedSinceGrant[event] += 1;
          expect(firedSinceGrant.free_credits_low).toBeLessThanOrEqual(1);
          expect(firedSinceGrant.free_credits_exhausted).toBeLessThanOrEqual(1);
          if ("keyId" in input && input.keyId !== runtime.keyId) {
            expect(accepted).toBe(false);
            expect(run.machine).toEqual(before.machine);
          }
          if (input.kind !== "main" && beforeState === "other-device") {
            expect(after).toBe("other-device");
          }
          if (input.kind === "credit-check") {
            expect(after === "other-device" && beforeState !== "other-device").toBe(false);
            const thin = input.read.kind === "credits" && input.read.credits <= input.threshold;
            if (after === "out-of-credits" && beforeState !== "out-of-credits")
              expect(thin).toBe(true);
          }
          if (input.kind === "main") {
            const { event } = input;
            if (event.kind === "sign-in-started" && before.machine.flow !== null) {
              expect(accepted).toBe(false);
            }
            if (event.kind === "delete-started" && before.machine.flow !== null) {
              expect(accepted).toBe(false);
            }
            if (
              accepted &&
              (event.kind === "signed-out" ||
                event.kind === "switch-committed" ||
                (event.kind === "delete-ended" && event.outcome === "erased"))
            ) {
              expect(freeCoachView(run.machine, runtime, null).keyStored).toBe(false);
              expect(run.machine.record.markers).toEqual(before.machine.record.markers);
            }
            if (event.kind === "delete-ended" && event.outcome !== "erased") {
              expect(run.machine.record).toEqual(before.machine.record);
            }
            if (
              event.kind === "sign-in-ended" &&
              ["canceled", "not-finished", "failed", "rate-limited", "unavailable"].includes(
                event.outcome.status,
              ) &&
              before.machine.flow?.kind === "sign-in"
            ) {
              expect(run.machine.record).toEqual(before.machine.record);
              expect(run.machine.paused).toBe(before.machine.paused);
              expect(run.machine.flow).toBeNull();
            }
            if (accepted && event.kind === "sign-in-ended" && event.outcome.status === "rotated") {
              const { low, exhausted } = before.machine.record.markers;
              expect(run.machine.record.markers.low || !low).toBe(true);
              expect(run.machine.record.markers.exhausted || !exhausted).toBe(true);
            }
            if (
              accepted &&
              event.kind === "sign-in-ended" &&
              event.outcome.status === "noCredits"
            ) {
              expect(after).toBe("out-of-credits");
              expect(freeCoachView(run.machine, runtime, null)).toMatchObject({
                selected: true,
                keyStored: false,
              });
            }
          }
          if (run.machine.flow === null && runtime.provider !== "enduragent-free") {
            expect(after === "signed-out" || after === "paused").toBe(true);
            expect(freeCoachBlockedHold(run.machine, runtime)).toBeNull();
          }
        }
      }),
      { numRuns: 400 },
    );
  });
});
