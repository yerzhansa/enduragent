import { createHash } from "node:crypto";
import { runOn, type RunSummary } from "./athlete-run.js";
import { sampleAthletes } from "./random-athletes.js";

export const SEALED_ATHLETES = 2000;

const MOST_WITHOUT_A_PLAN = 0.02;

export type SealedRun =
  | { readonly kind: "skipped"; readonly note: string }
  | { readonly kind: "crashed" }
  | {
      readonly kind: "done";
      readonly athletes: number;
      readonly withoutPlan: number;
      readonly brokenPromisesByCheck: Readonly<Record<string, number>>;
    };

export function seedFrom(secret: string): number {
  return createHash("sha256").update(secret).digest().readInt32BE(0);
}

export function sealedCounts({ athletes, withoutPlan, unexplained }: RunSummary): SealedRun {
  const counts: Record<string, number> = {};
  for (const { checkId } of unexplained) counts[checkId] = (counts[checkId] ?? 0) + 1;
  return { kind: "done", athletes, withoutPlan, brokenPromisesByCheck: counts };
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
    return sealedCounts(run(sampleAthletes(seedFrom(secret), count)));
  } catch {
    return { kind: "crashed" };
  }
}

export function everyPromiseKept(run: SealedRun): boolean {
  return (
    run.kind === "done" &&
    run.athletes > 0 &&
    run.withoutPlan <= run.athletes * MOST_WITHOUT_A_PLAN &&
    Object.values(run.brokenPromisesByCheck).every((count) => count === 0)
  );
}
