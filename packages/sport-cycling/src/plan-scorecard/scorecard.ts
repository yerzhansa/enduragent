import type { AthleteCard } from "./athlete.js";
import type { ScorecardPlan } from "./plan.js";
import { PROMISE_CHECKS } from "./promises/index.js";
import { QUALITY_CHECKS } from "./quality/index.js";
import type { CheckResult, DisputedCheck, PlanCheck } from "./result.js";
import type { Thresholds } from "./thresholds/index.js";

export interface ScoredCheck {
  readonly check: PlanCheck;
  readonly outcome: CheckResult;
  readonly disputed: string | null;
}

export const PLAN_CHECKS: readonly PlanCheck[] = [...PROMISE_CHECKS, ...QUALITY_CHECKS];

export function scorePlan(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
  disputes: readonly DisputedCheck[] = [],
): readonly ScoredCheck[] {
  const about = disputes.filter((dispute) => dispute.plan === plan.title);
  return PLAN_CHECKS.map((check) => ({
    check,
    outcome: check.run(plan, athlete, thresholds),
    disputed: about.find(({ checkId }) => checkId === check.id)?.reason ?? null,
  }));
}
