import type { AthleteCard } from "../../src/plan-scorecard/athlete.js";
import { violationText } from "../../src/plan-scorecard/outcome.js";
import type { ScorecardPlan } from "../../src/plan-scorecard/plan.js";
import { PROMISE_CHECKS } from "../../src/plan-scorecard/promises/index.js";
import type { CheckResult } from "../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../src/plan-scorecard/thresholds/index.js";
import { SOUND_ATHLETE } from "./plans/sound-plan.js";

export function outcomeOf(
  id: string,
  plan: ScorecardPlan,
  athlete: Partial<AthleteCard> = {},
): CheckResult {
  const check = PROMISE_CHECKS.find((candidate) => candidate.id === id);
  if (check === undefined) throw new Error(`No promise check is called ${id}.`);
  return check.run(plan, { ...SOUND_ATHLETE, ...athlete }, PROVISIONAL_THRESHOLDS);
}

export const textsOf = (outcome: CheckResult): string[] =>
  outcome.result === "fail" ? outcome.violations.map(violationText) : [outcome.result];

export const weeksIn = (outcome: CheckResult): (number | null)[] =>
  outcome.result === "fail" ? outcome.violations.map(({ place }) => place.week) : [];
