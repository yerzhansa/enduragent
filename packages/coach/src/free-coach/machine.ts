import {
  FREE_COACH_PROVIDER,
  FREE_COACH_SIGN_IN_LINE_CREDITS,
  type FreeCoachErasePhase,
  type FreeCoachEvent,
  type FreeCoachFailure,
  type FreeCoachMainEvent,
  type FreeCoachRecord,
  type FreeCoachSignInOutcome,
  type FreeCoachSignInPhase,
  type FreeCoachState,
  type FreeCoachView,
  type LlmProvider,
} from "@enduragent/coach-contract";

export const LOW_CREDITS_LINE = 10;
const LINE = FREE_COACH_SIGN_IN_LINE_CREDITS;

export interface FreeCoachRuntime {
  readonly provider: LlmProvider | null;
  readonly keyId: string | null;
}

export type FreeCoachFlow =
  | { readonly kind: "sign-in"; readonly phase: FreeCoachSignInPhase }
  | { readonly kind: "delete"; readonly phase: FreeCoachErasePhase };

export interface FreeCoachMachine {
  readonly record: FreeCoachRecord;
  readonly flow: FreeCoachFlow | null;
  readonly paused: boolean;
  readonly lastFailure: FreeCoachFailure | null;
}

export type FreeCoachRead =
  | { readonly kind: "credits"; readonly credits: number }
  | { readonly kind: "failed" }
  | { readonly kind: "refused" };

export type FreeCoachInput =
  | { readonly kind: "main"; readonly event: FreeCoachEvent }
  | {
      readonly kind: "balance";
      readonly read: FreeCoachRead;
      readonly startedAt: string;
      readonly keyId: string | null;
    }
  | {
      readonly kind: "credit-check";
      readonly read: FreeCoachRead;
      readonly threshold: number;
      readonly keyId: string | null;
    }
  | { readonly kind: "reply"; readonly costUsd: number }
  | { readonly kind: "turn-refused"; readonly keyId: string | null };

export interface FreeCoachContext {
  readonly runtime: FreeCoachRuntime;
  readonly now: string;
}

export type FreeCoachUsageEvent = "free_credits_low" | "free_credits_exhausted";

export interface FreeCoachStep {
  readonly machine: FreeCoachMachine;
  readonly fired: readonly FreeCoachUsageEvent[];
  readonly accepted: boolean;
}

interface Moved {
  readonly machine: FreeCoachMachine;
  readonly accepted: boolean;
  readonly newGrant?: boolean;
}

export function emptyFreeCoachRecord(): FreeCoachRecord {
  return {
    version: 1,
    usedBefore: false,
    selectedWithoutKey: false,
    creditsPerUsd: null,
    catalog: null,
    balance: null,
    stale: false,
    confirmedOut: null,
    otherDevice: false,
    markers: { low: false, exhausted: false },
  };
}

export function startFreeCoachMachine(record: FreeCoachRecord): FreeCoachMachine {
  return { record, flow: null, paused: false, lastFailure: null };
}

export function wholeCredits(usd: number, creditsPerUsd: number): number {
  return Math.max(0, Math.floor(Math.round(usd * creditsPerUsd * 1e6) / 1e6));
}

const selectsFreeCoach = (runtime: FreeCoachRuntime): boolean =>
  runtime.provider === FREE_COACH_PROVIDER;
const keyHeld = (runtime: FreeCoachRuntime): boolean => runtime.keyId !== null;
const holdsFreeCoachKey = (runtime: FreeCoachRuntime): boolean =>
  selectsFreeCoach(runtime) && keyHeld(runtime);

export function steadyFreeCoachState(
  record: FreeCoachRecord,
  runtime: FreeCoachRuntime,
): FreeCoachState {
  if (!selectsFreeCoach(runtime)) return "signed-out";
  if (!keyHeld(runtime)) return record.selectedWithoutKey ? "out-of-credits" : "signed-out";
  if (record.otherDevice) return "other-device";
  if (record.confirmedOut !== null || record.balance?.credits === 0) return "out-of-credits";
  if (record.balance !== null && record.balance.credits <= LOW_CREDITS_LINE) return "low";
  return "connected";
}

export function freeCoachState(
  machine: FreeCoachMachine,
  runtime: FreeCoachRuntime,
): FreeCoachState {
  if (machine.flow?.kind === "sign-in") return "signing-in";
  if (machine.flow?.kind === "delete") return "deleting";
  if (machine.paused) return "paused";
  return steadyFreeCoachState(machine.record, runtime);
}

export function freeCoachView(
  machine: FreeCoachMachine,
  runtime: FreeCoachRuntime,
  modelUpdate: FreeCoachView["modelUpdate"],
): FreeCoachView {
  const { record, flow } = machine;
  return {
    state: freeCoachState(machine, runtime),
    selected: selectsFreeCoach(runtime),
    credits: record.balance?.credits ?? null,
    stale: record.stale,
    keyStored: holdsFreeCoachKey(runtime),
    usedBefore: record.usedBefore,
    catalog: record.catalog,
    signIn: flow?.kind === "sign-in" ? { phase: flow.phase } : null,
    erase: flow?.kind === "delete" ? { phase: flow.phase } : null,
    modelUpdate,
    lastFailure: machine.lastFailure,
  };
}

export function freeCoachBlockedHold(
  machine: FreeCoachMachine,
  runtime: FreeCoachRuntime,
): "billing" | "auth" | null {
  if (!holdsFreeCoachKey(runtime)) return null;
  if (machine.record.otherDevice) return "auth";
  return machine.record.balance?.credits === 0 ? "billing" : null;
}

const confirmedAt = (record: FreeCoachRecord, threshold: number) => ({
  threshold: Math.max(record.confirmedOut?.threshold ?? 0, threshold),
});

const leftFreeCoach = (record: FreeCoachRecord): FreeCoachRecord => ({
  ...record,
  balance: null,
  stale: false,
  confirmedOut: null,
  otherDevice: false,
  selectedWithoutKey: false,
});

function withCredits(
  record: FreeCoachRecord,
  credits: number,
  now: string,
  startedAt?: string,
): FreeCoachRecord {
  const estimate = record.balance;
  const raced =
    startedAt !== undefined &&
    estimate?.source === "reply" &&
    estimate.at > startedAt &&
    estimate.credits < credits;
  const balance = raced ? estimate : { credits, at: now, source: "read" as const };
  const out = record.confirmedOut;
  const leaves = out !== null && balance.credits > Math.max(LINE, out.threshold);
  return {
    ...record,
    balance,
    stale: false,
    confirmedOut: balance.credits === 0 ? confirmedAt(record, LINE) : leaves ? null : out,
  };
}

function afterReply(record: FreeCoachRecord, costUsd: number, now: string): FreeCoachRecord {
  const { balance, creditsPerUsd } = record;
  if (balance === null || creditsPerUsd === null) return record;
  const credits = wholeCredits(balance.credits / creditsPerUsd - costUsd, creditsPerUsd);
  return {
    ...record,
    balance: { credits, at: now, source: "reply" },
    confirmedOut: credits === 0 ? confirmedAt(record, LINE) : record.confirmedOut,
  };
}

function afterRead(
  record: FreeCoachRecord,
  read: FreeCoachRead,
  now: string,
  startedAt: string,
): FreeCoachRecord {
  if (read.kind === "refused") return { ...record, otherDevice: true };
  if (read.kind === "failed") return { ...record, stale: true };
  return withCredits(record, read.credits, now, startedAt);
}

function afterCreditCheck(
  record: FreeCoachRecord,
  read: FreeCoachRead,
  threshold: number,
  now: string,
): FreeCoachRecord {
  if (read.kind !== "credits") return { ...record, stale: true };
  if (read.credits > threshold) return withCredits(record, read.credits, now);
  return {
    ...record,
    balance: { credits: read.credits, at: now, source: "read" },
    stale: false,
    confirmedOut: confirmedAt(record, threshold),
  };
}

const endedWithoutCredits = (machine: FreeCoachMachine): Moved => ({
  machine: {
    ...machine,
    record: { ...machine.record, usedBefore: true },
    lastFailure: { kind: "no-credits" },
  },
  accepted: true,
});

function signInEnded(
  machine: FreeCoachMachine,
  outcome: FreeCoachSignInOutcome,
  { runtime, now }: FreeCoachContext,
): Moved {
  const ended = machine.flow?.kind === "sign-in" ? { ...machine, flow: null } : machine;
  const ignored = { machine: ended, accepted: false };
  const { record } = ended;
  switch (outcome.status) {
    case "granted":
    case "rotated": {
      const thin = outcome.remainingCredits <= LINE;
      const anotherLane = runtime.provider !== null && !selectsFreeCoach(runtime);
      if (outcome.status === "rotated" && thin && anotherLane) return endedWithoutCredits(ended);
      if (!holdsFreeCoachKey(runtime)) return ignored;
      const granted = outcome.status === "granted";
      const next: FreeCoachRecord = {
        ...record,
        usedBefore: true,
        selectedWithoutKey: false,
        creditsPerUsd: outcome.creditsPerUsd,
        balance: { credits: outcome.remainingCredits, at: now, source: "grant" },
        stale: false,
        otherDevice: false,
        confirmedOut: thin ? { threshold: LINE } : null,
        markers: granted ? { low: false, exhausted: false } : record.markers,
      };
      const machineAfter = { ...ended, record: next, paused: false, lastFailure: null };
      return { machine: machineAfter, accepted: true, newGrant: granted };
    }
    case "noCredits": {
      if (!selectsFreeCoach(runtime) || keyHeld(runtime)) return ignored;
      const next: FreeCoachRecord = {
        ...record,
        usedBefore: true,
        selectedWithoutKey: true,
        balance: { credits: 0, at: now, source: "grant" },
        stale: false,
        otherDevice: false,
        confirmedOut: confirmedAt(record, LINE),
      };
      return {
        machine: { ...ended, record: next, paused: false, lastFailure: null },
        accepted: true,
      };
    }
    case "noCreditsKept":
      return selectsFreeCoach(runtime) ? ignored : endedWithoutCredits(ended);
    case "noCreditsUnchanged":
      return endedWithoutCredits(ended);
    case "paused":
      return { machine: { ...ended, paused: true, lastFailure: null }, accepted: true };
    case "canceled":
      return { machine: { ...ended, lastFailure: null }, accepted: true };
    case "not-finished":
    case "not-switched":
    case "failed":
    case "rate-limited":
    case "unavailable":
      return {
        machine: { ...ended, lastFailure: { kind: "sign-in", reason: outcome.status } },
        accepted: true,
      };
    case "not-saved":
      return {
        machine: {
          ...ended,
          lastFailure: { kind: "sign-in", reason: "not-saved", refusal: outcome.refusal },
        },
        accepted: true,
      };
  }
}

function deleteEnded(
  machine: FreeCoachMachine,
  outcome: Extract<FreeCoachMainEvent, { kind: "delete-ended" }>["outcome"],
  runtime: FreeCoachRuntime,
): Moved {
  const ended = machine.flow?.kind === "delete" ? { ...machine, flow: null } : machine;
  if (outcome === "failed") {
    return { machine: { ...ended, lastFailure: { kind: "delete" } }, accepted: true };
  }
  if (outcome === "canceled") return { machine: { ...ended, lastFailure: null }, accepted: true };
  if (keyHeld(runtime)) return { machine: ended, accepted: false };
  const record = { ...leftFreeCoach(ended.record), usedBefore: false };
  return { machine: { ...ended, record, paused: false, lastFailure: null }, accepted: true };
}

function leave(machine: FreeCoachMachine, allowed: boolean): Moved {
  if (!allowed) return { machine, accepted: false };
  const record = leftFreeCoach(machine.record);
  return { machine: { ...machine, record, paused: false, lastFailure: null }, accepted: true };
}

function startFlow(machine: FreeCoachMachine, flow: FreeCoachFlow): Moved {
  if (machine.flow !== null) return { machine, accepted: false };
  return { machine: { ...machine, flow, lastFailure: null }, accepted: true };
}

function onEvent(
  machine: FreeCoachMachine,
  event: FreeCoachEvent,
  context: FreeCoachContext,
): Moved {
  const { runtime } = context;
  const { flow } = machine;
  switch (event.kind) {
    case "focus":
      return { machine, accepted: true };
    case "sign-in-started":
      return startFlow(machine, { kind: "sign-in", phase: "waiting-for-browser" });
    case "sign-in-phase":
      return flow?.kind === "sign-in"
        ? { machine: { ...machine, flow: { ...flow, phase: event.phase } }, accepted: true }
        : { machine, accepted: false };
    case "sign-in-ended":
      return flow?.kind === "delete"
        ? { machine, accepted: false }
        : signInEnded(machine, event.outcome, context);
    case "delete-started": {
      const phase = holdsFreeCoachKey(runtime) ? "erase-with-key" : "google-for-erase";
      return startFlow(machine, { kind: "delete", phase });
    }
    case "delete-phase":
      return flow?.kind === "delete"
        ? { machine: { ...machine, flow: { ...flow, phase: event.phase } }, accepted: true }
        : { machine, accepted: false };
    case "delete-ended":
      return flow?.kind === "sign-in"
        ? { machine, accepted: false }
        : deleteEnded(machine, event.outcome, runtime);
    case "switch-committed":
      return leave(machine, !selectsFreeCoach(runtime));
    case "signed-out":
    case "key-lost":
      return leave(machine, !keyHeld(runtime));
    case "catalog": {
      const { model, starterCredits, freeGrants, creditsPerUsd } = event;
      const record = {
        ...machine.record,
        creditsPerUsd,
        catalog: { model, starterCredits, freeGrants },
      };
      return { machine: { ...machine, record }, accepted: true };
    }
  }
}

function move(machine: FreeCoachMachine, input: FreeCoachInput, context: FreeCoachContext): Moved {
  if (input.kind === "main") return onEvent(machine, input.event, context);
  if (!holdsFreeCoachKey(context.runtime)) return { machine, accepted: false };
  if (input.kind !== "reply" && input.keyId !== context.runtime.keyId) {
    return { machine, accepted: false };
  }
  const { record } = machine;
  const { now } = context;
  const next = (changed: FreeCoachRecord): Moved => ({
    machine: { ...machine, record: changed },
    accepted: true,
  });
  switch (input.kind) {
    case "balance":
      return next(afterRead(record, input.read, now, input.startedAt));
    case "credit-check":
      return next(afterCreditCheck(record, input.read, input.threshold, now));
    case "reply":
      return next(afterReply(record, input.costUsd, now));
    case "turn-refused":
      return next({ ...record, otherDevice: true });
  }
}

function fire(
  before: FreeCoachState,
  after: FreeCoachState,
  record: FreeCoachRecord,
): { readonly record: FreeCoachRecord; readonly fired: readonly FreeCoachUsageEvent[] } {
  const { markers } = record;
  if (after === before) return { record, fired: [] };
  if (after === "low" && !markers.low) {
    return {
      record: { ...record, markers: { ...markers, low: true } },
      fired: ["free_credits_low"],
    };
  }
  if (after === "out-of-credits" && !markers.exhausted) {
    const next = { ...record, markers: { ...markers, exhausted: true } };
    return { record: next, fired: ["free_credits_exhausted"] };
  }
  return { record, fired: [] };
}

export function stepFreeCoach(
  machine: FreeCoachMachine,
  input: FreeCoachInput,
  context: FreeCoachContext,
): FreeCoachStep {
  const moved = move(machine, input, context);
  const before = moved.newGrant
    ? "signed-out"
    : steadyFreeCoachState(machine.record, context.runtime);
  const after = steadyFreeCoachState(moved.machine.record, context.runtime);
  const { record, fired } = fire(before, after, moved.machine.record);
  return { machine: { ...moved.machine, record }, fired, accepted: moved.accepted };
}
