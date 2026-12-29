import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import type { PairRule, PlanPair } from "../../../src/plan-scorecard/relations/pair-rule.js";
import type {
  PairResult,
  PairViolation,
} from "../../../src/plan-scorecard/relations/relation-result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { EditedPair, Input } from "./input-edits.js";
import type { InputRow, NamedEdit } from "./input-table.js";

export type Planner = (input: Input) => ScorecardPlan | null;

export const todaysPlanner: Planner = (input) => {
  const draft = buildCreationDraft(input);
  return draft.kind === "draft" ? planOf(draft) : null;
};

export function remembering(planner: Planner): Planner {
  const plans = new WeakMap<Input, { readonly plan: ScorecardPlan | null }>();
  return (input) => {
    const known = plans.get(input) ?? { plan: planner(input) };
    plans.set(input, known);
    return known.plan;
  };
}

export interface PairOutcome {
  readonly input: string;
  readonly edit: string;
  readonly rule: PairRule;
  readonly edited: EditedPair;
  readonly pair: PlanPair;
  readonly outcome: PairResult;
}

export function pairOf(
  planner: Planner,
  edited: EditedPair,
  input: string,
  athlete: string,
): PlanPair {
  const { before, after, from, to } = edited;
  return {
    athlete,
    change: { input, from, to },
    before: { card: athleteCardOf(before), plan: planner(before) },
    after: { card: athleteCardOf(after), plan: planner(after) },
  };
}

export function outcomesOf(
  { input, edit }: { readonly input: string; readonly edit: NamedEdit },
  athletes: readonly Input[],
  planner: Planner,
  nameOf: (index: number) => string = (index) => `Athlete ${index + 1}`,
): PairOutcome[] {
  return athletes.flatMap((athlete, index) => {
    const edited = edit.edit(athlete);
    if (edited === null) return [];
    const pair = pairOf(planner, edited, input, nameOf(index));
    return edit.rules.map((rule) => ({
      input,
      edit: edit.name,
      rule,
      edited,
      pair,
      outcome: rule.run(pair, PROVISIONAL_THRESHOLDS),
    }));
  });
}

export function editsIn(table: readonly InputRow[]) {
  return table.flatMap((row) =>
    "edits" in row ? row.edits.map((edit) => ({ input: row.input, edit })) : [],
  );
}

export function violationsIn({ outcome }: PairOutcome): readonly PairViolation[] {
  return outcome.result === "fail" ? outcome.violations : [];
}
