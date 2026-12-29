import type { PlanCheck } from "../../../src/plan-scorecard/result.js";
import { PLAN_CHECKS } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import type { FaultCase, MustFire } from "./fault.js";
import { PROVING_PLAN } from "./proving-plan.js";

function weeksThatFail(check: PlanCheck, { plan, athlete }: WrittenPlan): (number | null)[] {
  const outcome = check.run(plan, athlete, PROVISIONAL_THRESHOLDS);
  return outcome.result === "fail"
    ? [...new Set(outcome.violations.map(({ place }) => place.week))]
    : [];
}

export function newFindings({ base = PROVING_PLAN, broken }: FaultCase): MustFire[] {
  return PLAN_CHECKS.flatMap((check) => {
    const before = weeksThatFail(check, base);
    return weeksThatFail(check, broken)
      .filter((week) => !before.includes(week))
      .map((week) => ({ checkId: check.id, week }));
  });
}
