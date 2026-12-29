import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import type { PairRule } from "../../../src/plan-scorecard/relations/pair-rule.js";
import {
  pairViolationText,
  type PairResult,
} from "../../../src/plan-scorecard/relations/relation-result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { SOUND_ATHLETE } from "../plans/sound-plan.js";

export interface Answers {
  readonly before?: Partial<AthleteCard>;
  readonly after?: Partial<AthleteCard>;
}

export function judge(
  rule: PairRule,
  before: ScorecardPlan | null,
  after: ScorecardPlan | null,
  answers: Answers = {},
): PairResult {
  return rule.run(
    {
      athlete: "Athlete 1",
      change: { input: "weekly hours", from: "6 hours", to: "7 hours" },
      before: { card: { ...SOUND_ATHLETE, ...answers.before }, plan: before },
      after: { card: { ...SOUND_ATHLETE, ...answers.after }, plan: after },
    },
    PROVISIONAL_THRESHOLDS,
  );
}

export const textsOf = (outcome: PairResult): string[] =>
  outcome.result === "fail" ? outcome.violations.map(pairViolationText) : [outcome.result];
