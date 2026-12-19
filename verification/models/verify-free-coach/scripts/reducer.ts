// Runs the Free Coach reducer (packages/coach/src/free-coach/machine.ts) on every
// situation and input of the model, and reads its transition table in model terms.
// facts.ts says what the model expects; check.ts compares the two.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type * as Machine from "../../../../packages/coach/src/free-coach/machine.ts";

export const MACHINE = "packages/coach/src/free-coach/machine.ts";
const CONTRACT = "packages/coach-contract/dist/index.js";

export type Fc =
  | "SignedOut"
  | "SigningIn"
  | "Paused"
  | "Connected"
  | "Low"
  | "OutOfCredits"
  | "OtherDevice"
  | "EraseWithKey"
  | "GoogleForErase"
  | "EraseWithCode";
export type Before = "SignedOut" | "Paused" | "Connected" | "Low" | "OutOfCredits" | "OtherDevice";
export type Lane = "free" | "other" | "none";
export type Band = "plenty" | "low" | "thin" | "empty";
export type Read = Band | "failed" | "refused";
export type Mark = "low" | "exhausted";
export type Event = "free_credits_low" | "free_credits_exhausted";

/** What the reducer sees when an input arrives. Main changes the key and the
 * selected AI before it reports an event, so lane and key are the values after that. */
export interface Situation {
  readonly fc: Fc;
  /** The state a running flow goes back to; the state itself when no flow runs. */
  readonly before: Before;
  readonly lane: Lane;
  readonly key: boolean;
  /** The key that Before held; the key itself when no flow runs. */
  readonly beforeKey?: boolean;
  readonly marks?: readonly Mark[];
}

export type Input =
  | { readonly kind: "sign-in-started" }
  | { readonly kind: "sign-in-phase" }
  | { readonly kind: "sign-in-ended"; readonly status: "granted" | "rotated"; readonly band: Band }
  | {
      readonly kind: "sign-in-ended";
      readonly status:
        | "noCredits"
        | "noCreditsKept"
        | "noCreditsUnchanged"
        | "paused"
        | "canceled"
        | "not-finished"
        | "not-switched"
        | "failed"
        | "rate-limited"
        | "unavailable";
    }
  | { readonly kind: "sign-in-ended"; readonly status: "not-saved" }
  | { readonly kind: "delete-started" }
  | {
      readonly kind: "delete-phase";
      readonly phase: "erase-with-key" | "google-for-erase" | "erase-with-code";
    }
  | { readonly kind: "delete-ended"; readonly outcome: "erased" | "failed" | "canceled" }
  | { readonly kind: "switch-committed" }
  | { readonly kind: "signed-out" }
  | { readonly kind: "key-lost" }
  | { readonly kind: "catalog" }
  | { readonly kind: "focus" }
  | { readonly kind: "balance"; readonly read: Read; readonly old?: true }
  | { readonly kind: "credit-check"; readonly read: Read; readonly old?: true }
  | { readonly kind: "reply" }
  | { readonly kind: "turn-refused"; readonly old?: true };

/** The reducer's answer in model terms. */
export interface Outcome {
  readonly fc: Fc;
  readonly before: Before;
  readonly fired: readonly Event[];
  readonly marks: readonly Mark[];
  readonly accepted: boolean;
}

export interface Reducer {
  readonly step: (situation: Situation, input: Input) => Outcome;
  /** The situation as the reducer reads it, before any input. */
  readonly start: (situation: Situation) => Pick<Outcome, "fc" | "before" | "marks">;
  /** Credits for each band, from the reducer's own lines. */
  readonly credits: Readonly<Record<Band, number>>;
}

export class ReducerMissing extends Error {}

const BANDS: readonly Band[] = ["plenty", "low", "thin", "empty"];
const READS: readonly Read[] = [...BANDS, "failed", "refused"];
const OTHER_LANE = "openrouter";
const KEY_ID = "stored-key-id";
const keyIdOf = (input: { readonly old?: true }): string =>
  input.old === true ? "earlier-key-id" : KEY_ID;
// Made-up values: the table does not depend on them.
const AT = "1998-03-04T05:06:07.000Z";
const CATALOG = {
  model: "example/model",
  starterCredits: 3,
  freeGrants: "open",
  creditsPerUsd: 7,
  creditsOrigin: null,
} as const;

export const INPUTS: readonly Input[] = [
  { kind: "sign-in-started" },
  { kind: "sign-in-phase" },
  ...BANDS.flatMap((band) =>
    (["granted", "rotated"] as const).map((status): Input => ({
      kind: "sign-in-ended",
      status,
      band,
    })),
  ),
  ...(
    [
      "noCredits",
      "noCreditsKept",
      "noCreditsUnchanged",
      "paused",
      "canceled",
      "not-finished",
      "not-switched",
      "failed",
      "rate-limited",
      "unavailable",
    ] as const
  ).map((status): Input => ({ kind: "sign-in-ended", status })),
  { kind: "sign-in-ended", status: "not-saved" },
  { kind: "delete-started" },
  ...(["erase-with-key", "google-for-erase", "erase-with-code"] as const).map((phase): Input => ({
    kind: "delete-phase",
    phase,
  })),
  ...(["erased", "failed", "canceled"] as const).map((outcome): Input => ({
    kind: "delete-ended",
    outcome,
  })),
  { kind: "switch-committed" },
  { kind: "signed-out" },
  { kind: "key-lost" },
  { kind: "catalog" },
  { kind: "focus" },
  ...READS.map((read): Input => ({ kind: "balance", read })),
  ...READS.map((read): Input => ({ kind: "credit-check", read })),
  // Answers for a key this computer no longer stores (`old`).
  { kind: "balance", read: "refused", old: true },
  { kind: "balance", read: "plenty", old: true },
  { kind: "credit-check", read: "thin", old: true },
  { kind: "credit-check", read: "refused", old: true },
  { kind: "turn-refused", old: true },
  { kind: "reply" },
  { kind: "turn-refused" },
];

export function describeSituation(situation: Situation): string {
  const flow = situation.fc === situation.before ? "" : ` (from ${situation.before})`;
  const marks = situation.marks?.length ? `, markers ${situation.marks.join("+")}` : "";
  return `${situation.fc}${flow}, lane ${situation.lane}, ${situation.key ? "key" : "no key"}${marks}`;
}

export function describeInput(input: Input): string {
  switch (input.kind) {
    case "sign-in-ended":
      return "band" in input
        ? `sign-in-ended ${input.status} ${input.band}`
        : `sign-in-ended ${input.status}`;
    case "delete-phase":
      return `delete-phase ${input.phase}`;
    case "delete-ended":
      return `delete-ended ${input.outcome}`;
    case "balance":
    case "credit-check":
      return `${input.kind} ${input.read}${input.old ? " (earlier key)" : ""}`;
    case "turn-refused":
      return `turn-refused${input.old ? " (earlier key)" : ""}`;
    default:
      return input.kind;
  }
}

export function describeOutcome(outcome: Outcome): string {
  const back = outcome.fc === outcome.before ? "" : ` (back to ${outcome.before})`;
  const fired = outcome.fired.length === 0 ? "no event" : outcome.fired.join("+");
  const marks = outcome.marks.length === 0 ? "no markers" : `markers ${outcome.marks.join("+")}`;
  return `${outcome.fc}${back}, ${fired}, ${marks}${outcome.accepted ? "" : ", refused"}`;
}

const STEADY: Record<string, Before> = {
  "signed-out": "SignedOut",
  paused: "Paused",
  connected: "Connected",
  low: "Low",
  "out-of-credits": "OutOfCredits",
  "other-device": "OtherDevice",
};

const PHASE: Record<string, Fc> = {
  "erase-with-key": "EraseWithKey",
  "google-for-erase": "GoogleForErase",
  "erase-with-code": "EraseWithCode",
};

/** Loads the reducer from root. Exits through ReducerMissing when the packages are not built. */
export async function loadReducer(root: string): Promise<Reducer> {
  if (!existsSync(join(root, CONTRACT)))
    throw new ReducerMissing(
      `${CONTRACT} is missing, so the reducer cannot run. Build the packages first: pnpm -r build`,
    );
  const machine = (await import(pathToFileURL(join(root, MACHINE)).href)) as typeof Machine;
  const contract = (await import(pathToFileURL(join(root, CONTRACT)).href)) as {
    readonly FREE_COACH_PROVIDER: string;
    readonly FREE_COACH_SIGN_IN_LINE_CREDITS: number;
  };
  const line = contract.FREE_COACH_SIGN_IN_LINE_CREDITS;
  const lowLine = machine.LOW_CREDITS_LINE;
  if (!(line >= 1 && line + 1 <= lowLine))
    throw new Error(`${MACHINE}: the out-of-credits line must be below the low-credits line`);
  const credits: Record<Band, number> = {
    plenty: lowLine + 1,
    low: line + 1,
    thin: line,
    empty: 0,
  };

  const record = (situation: Situation): Machine.FreeCoachMachine["record"] => {
    const base = { ...machine.emptyFreeCoachRecord(), usedBefore: true };
    const markers = {
      low: situation.marks?.includes("low") ?? false,
      exhausted: situation.marks?.includes("exhausted") ?? false,
    };
    const balance = (band: Band) => ({ credits: credits[band], at: AT, source: "read" as const });
    switch (situation.before) {
      case "SignedOut":
      case "Paused":
        return { ...base, markers };
      case "Connected":
        return { ...base, markers, balance: balance("plenty") };
      case "Low":
        return { ...base, markers, balance: balance("low") };
      case "OutOfCredits":
        return (situation.beforeKey ?? situation.key)
          ? { ...base, markers, balance: balance("thin"), confirmedOut: { threshold: line } }
          : {
              ...base,
              markers,
              balance: balance("empty"),
              selectedWithoutKey: true,
              confirmedOut: { threshold: line },
            };
      case "OtherDevice":
        return { ...base, markers, balance: balance("plenty"), otherDevice: true };
    }
  };

  const flowOf = (fc: Fc): Machine.FreeCoachFlow | null => {
    if (fc === "SigningIn") return { kind: "sign-in", phase: "waiting-for-browser" };
    if (fc === "EraseWithKey") return { kind: "delete", phase: "erase-with-key" };
    if (fc === "GoogleForErase") return { kind: "delete", phase: "google-for-erase" };
    if (fc === "EraseWithCode") return { kind: "delete", phase: "erase-with-code" };
    return null;
  };

  const runtimeOf = (situation: Situation): Machine.FreeCoachRuntime => ({
    provider:
      situation.lane === "free"
        ? (contract.FREE_COACH_PROVIDER as Machine.FreeCoachRuntime["provider"])
        : situation.lane === "other"
          ? OTHER_LANE
          : null,
    keyId: situation.key ? KEY_ID : null,
  });

  const read = (value: Read): Machine.FreeCoachRead =>
    value === "failed" || value === "refused"
      ? { kind: value }
      : { kind: "credits", credits: credits[value] };

  const inputOf = (input: Input): Machine.FreeCoachInput => {
    switch (input.kind) {
      case "balance":
        return { kind: "balance", read: read(input.read), startedAt: AT, keyId: keyIdOf(input) };
      case "credit-check":
        return {
          kind: "credit-check",
          read: read(input.read),
          threshold: line,
          keyId: keyIdOf(input),
        };
      case "reply":
        return { kind: "reply", costUsd: 0 };
      case "turn-refused":
        return { kind: "turn-refused", keyId: keyIdOf(input) };
      case "sign-in-phase":
        return { kind: "main", event: { kind: "sign-in-phase", phase: "completing-sign-in" } };
      case "sign-in-ended":
        return {
          kind: "main",
          event: {
            kind: "sign-in-ended",
            outcome:
              "band" in input
                ? {
                    status: input.status,
                    remainingCredits: credits[input.band],
                    creditsPerUsd: CATALOG.creditsPerUsd,
                  }
                : input.status === "not-saved"
                  ? { status: input.status, refusal: "encryption-unavailable" }
                  : { status: input.status },
          },
        };
      case "catalog":
        return { kind: "main", event: { kind: "catalog", ...CATALOG } };
      default:
        return { kind: "main", event: input };
    }
  };

  const abstract = (
    state: Machine.FreeCoachMachine,
    runtime: Machine.FreeCoachRuntime,
  ): Pick<Outcome, "fc" | "before" | "marks"> => {
    const steady = machine.steadyFreeCoachState(state.record, runtime);
    const before = state.paused ? "Paused" : STEADY[steady];
    if (before === undefined) throw new Error(`${MACHINE}: unknown state ${steady}`);
    const flow = state.flow;
    const fc = flow === null ? before : flow.kind === "sign-in" ? "SigningIn" : PHASE[flow.phase];
    if (fc === undefined) throw new Error(`${MACHINE}: unknown flow ${JSON.stringify(flow)}`);
    const { markers } = state.record;
    const marks: Mark[] = [];
    if (markers.low) marks.push("low");
    if (markers.exhausted) marks.push("exhausted");
    return { fc, before, marks };
  };

  const machineOf = (situation: Situation): Machine.FreeCoachMachine => ({
    ...machine.startFreeCoachMachine(record(situation)),
    flow: flowOf(situation.fc),
    paused: situation.before === "Paused",
  });

  return {
    credits,
    start: (situation) => abstract(machineOf(situation), runtimeOf(situation)),
    step(situation, input) {
      const runtime = runtimeOf(situation);
      const result = machine.stepFreeCoach(machineOf(situation), inputOf(input), {
        runtime,
        now: AT,
      });
      return {
        ...abstract(result.machine, runtime),
        fired: result.fired,
        accepted: result.accepted,
      };
    },
  };
}
