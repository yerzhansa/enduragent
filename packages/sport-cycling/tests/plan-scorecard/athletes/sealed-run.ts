import { createHash } from "node:crypto";
import { runOn, withoutFinding, type RunSummary } from "./athlete-run.js";
import { tooOftenIn, type TooOften } from "./finding-rates.js";
import { sampleAthletes } from "./random-athletes.js";

export const SEALED_ATHLETES = 2000;

export type SealedRun =
  | { readonly kind: "skipped"; readonly note: string }
  | { readonly kind: "crashed" }
  | {
      readonly kind: "done";
      readonly athletes: number;
      readonly brokenWithoutFinding: readonly string[];
      readonly tooOften: readonly TooOften[];
    };

export function seedFrom(secret: string): number {
  return createHash("sha256").update(secret).digest().readInt32BE(0);
}

function sealedReport(summary: RunSummary): SealedRun {
  const broken = withoutFinding(summary.failures).map(({ checkId }) => checkId);
  return {
    kind: "done",
    athletes: summary.athletes,
    brokenWithoutFinding: [...new Set(broken)].sort(),
    tooOften: tooOftenIn(summary),
  };
}

export function sealedRun(
  secret: string | undefined,
  count = SEALED_ATHLETES,
  run: typeof runOn = runOn,
): SealedRun {
  if (secret === undefined || secret.trim() === "")
    return {
      kind: "skipped",
      note: "The sealed athletes were not checked: this run has no sealed seed.",
    };
  try {
    return sealedReport(run(sampleAthletes(seedFrom(secret), count)));
  } catch {
    return { kind: "crashed" };
  }
}

export function everyPromiseKept(run: SealedRun): boolean {
  return (
    run.kind === "done" &&
    run.athletes > 0 &&
    run.brokenWithoutFinding.length === 0 &&
    run.tooOften.length === 0
  );
}
