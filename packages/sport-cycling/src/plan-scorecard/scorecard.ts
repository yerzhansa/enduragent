import type { AthleteCard } from "./athlete.js";
import type { ScorecardPlan } from "./plan.js";
import { PROMISE_CHECKS } from "./promises/index.js";
import { QUALITY_CHECKS } from "./quality/index.js";
import type { CheckResult, PlanCheck } from "./result.js";
import type { Thresholds } from "./thresholds/index.js";

export interface ScoredCheck {
  readonly check: PlanCheck;
  readonly outcome: CheckResult;
}

export const PLAN_CHECKS: readonly PlanCheck[] = [...PROMISE_CHECKS, ...QUALITY_CHECKS];

export function scorePlan(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): readonly ScoredCheck[] {
  return PLAN_CHECKS.map((check) => ({ check, outcome: check.run(plan, athlete, thresholds) }));
}
