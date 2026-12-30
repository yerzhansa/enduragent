import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type { CheckResult, PlanCheck, Violation } from "../../../src/plan-scorecard/result.js";
import { PLAN_CHECKS, type ScoredCheck } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { FailedPlan } from "./easier-week-causes.js";
import { PROMISE_FINDINGS } from "./promise-findings.js";

export interface BrokenPromise {
  readonly checkId: string;
  readonly violation: Violation;
  readonly finding: string | null;
}

export type AthleteOutcome =
  | { readonly kind: "no-plan"; readonly reason: string }
  | {
      readonly kind: "scored";
      readonly scores: readonly ScoredCheck[];
      readonly broken: readonly BrokenPromise[];
    };

export interface Failure extends BrokenPromise {
  readonly input: CreationBuildInput;
}

export interface AthleteWithoutPlan {
  readonly input: CreationBuildInput;
  readonly reason: string;
}

export interface RunSummary {
  readonly athletes: number;
  readonly withoutPlan: readonly AthleteWithoutPlan[];
  readonly results: ReadonlyMap<string, ReadonlyMap<CheckResult["result"], number>>;
  readonly failures: readonly Failure[];
}

function findingFor(checkId: string, violation: Violation, failed: FailedPlan): string | null {
  const found = PROMISE_FINDINGS.find(
    (finding) => finding.checkId === checkId && finding.explains(violation, failed),
  );
  return found?.id ?? null;
}

export function brokenPromises(
  scores: readonly ScoredCheck[],
  failed: FailedPlan,
): readonly BrokenPromise[] {
  return scores.flatMap(({ check, outcome }) =>
    check.tier === "promise" && outcome.result === "fail"
      ? outcome.violations.map((violation) => ({
          checkId: check.id,
          violation,
          finding: findingFor(check.id, violation, failed),
        }))
      : [],
  );
}

export function outcomeFor(
  input: CreationBuildInput,
  known: Partial<AthleteCard> = {},
  checks: readonly PlanCheck[] = PLAN_CHECKS,
): AthleteOutcome {
  const draft = buildCreationDraft(input);
  if (draft.kind !== "draft") return { kind: "no-plan", reason: draft.explanation };
  const plan = planOf(draft);
  const athlete = { ...athleteCardOf(input), ...known };
  const scores = checks.map((check) => ({
    check,
    outcome: check.run(plan, athlete, PROVISIONAL_THRESHOLDS),
    disputed: null,
  }));
  return { kind: "scored", scores, broken: brokenPromises(scores, { plan, athlete, input }) };
}

function countOne<Key>(counts: Map<Key, number>, key: Key): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function runOn(
  inputs: readonly CreationBuildInput[],
  checks: readonly PlanCheck[] = PLAN_CHECKS,
): RunSummary {
  const results = new Map<string, Map<CheckResult["result"], number>>();
  const failures: Failure[] = [];
  const withoutPlan: AthleteWithoutPlan[] = [];
  for (const input of inputs) {
    const outcome = outcomeFor(input, {}, checks);
    if (outcome.kind === "no-plan") {
      withoutPlan.push({ input, reason: outcome.reason });
      continue;
    }
    for (const { check, outcome: result } of outcome.scores) {
      const counts = results.get(check.id) ?? new Map<CheckResult["result"], number>();
      countOne(counts, result.result);
      results.set(check.id, counts);
    }
    failures.push(...outcome.broken.map((broken) => ({ ...broken, input })));
  }
  return { athletes: inputs.length, withoutPlan, results, failures };
}

export function withoutFinding(failures: readonly Failure[]): Failure[] {
  return failures.filter(({ finding }) => finding === null);
}

export function plansPerFinding(failures: readonly Failure[]): ReadonlyMap<string, number> {
  const inputs = new Map<string, Set<CreationBuildInput>>();
  for (const { finding, input } of failures)
    if (finding !== null) inputs.set(finding, (inputs.get(finding) ?? new Set()).add(input));
  return new Map([...inputs].map(([finding, plans]) => [finding, plans.size]));
}
