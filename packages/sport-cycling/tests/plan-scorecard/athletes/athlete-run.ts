import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import { violationText } from "../../../src/plan-scorecard/outcome.js";
import type { CheckResult, Violation } from "../../../src/plan-scorecard/result.js";
import { scorePlan, type ScoredCheck } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { FailedPlan } from "./easier-week-causes.js";
import { PROMISE_FINDINGS, type PromiseFinding } from "./promise-findings.js";

export interface BrokenPromise {
  readonly checkId: string;
  readonly violation: Violation;
  readonly finding: PromiseFinding | null;
}

export type AthleteOutcome =
  | { readonly kind: "no-plan" }
  | {
      readonly kind: "scored";
      readonly scores: readonly ScoredCheck[];
      readonly broken: readonly BrokenPromise[];
    };

export interface UnexplainedFailure {
  readonly checkId: string;
  readonly text: string;
  readonly input: CreationBuildInput;
}

export interface RunSummary {
  readonly athletes: number;
  readonly withoutPlan: number;
  readonly results: ReadonlyMap<string, ReadonlyMap<CheckResult["result"], number>>;
  readonly plansPerFinding: ReadonlyMap<string, number>;
  readonly unexplained: readonly UnexplainedFailure[];
}

function findingFor(checkId: string, violation: Violation, failed: FailedPlan) {
  return (
    PROMISE_FINDINGS.find(
      (finding) => finding.checkId === checkId && finding.explains(violation, failed),
    ) ?? null
  );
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
): AthleteOutcome {
  const draft = buildCreationDraft(input);
  if (draft.kind !== "draft") return { kind: "no-plan" };
  const plan = planOf(draft);
  const athlete = { ...athleteCardOf(input), ...known };
  const scores = scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS);
  return { kind: "scored", scores, broken: brokenPromises(scores, { plan, athlete, input }) };
}

function countOne<Key>(counts: Map<Key, number>, key: Key): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function runOn(inputs: readonly CreationBuildInput[]): RunSummary {
  const results = new Map<string, Map<CheckResult["result"], number>>();
  const plansPerFinding = new Map<string, number>();
  const unexplained: UnexplainedFailure[] = [];
  let withoutPlan = 0;
  for (const input of inputs) {
    const outcome = outcomeFor(input);
    if (outcome.kind === "no-plan") {
      withoutPlan += 1;
      continue;
    }
    for (const { check, outcome: result } of outcome.scores) {
      const counts = results.get(check.id) ?? new Map<CheckResult["result"], number>();
      countOne(counts, result.result);
      results.set(check.id, counts);
    }
    const findings = outcome.broken.flatMap(({ finding }) => (finding === null ? [] : finding.id));
    for (const id of new Set(findings)) countOne(plansPerFinding, id);
    for (const { checkId, violation, finding } of outcome.broken)
      if (finding === null) unexplained.push({ checkId, text: violationText(violation), input });
  }
  return { athletes: inputs.length, withoutPlan, results, plansPerFinding, unexplained };
}
