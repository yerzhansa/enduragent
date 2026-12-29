import { describe, expect, it } from "vitest";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import type { ExpectedRange, Violation } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { plansForRandomAthletes } from "../athletes/todays-plans.js";
import { FAULTS } from "../faults/index.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import type { WrittenPlan } from "../plans/written-plan.js";

const SEED = 20_261_229;
const ATHLETES = 300;

const isInside = (measured: number, { atLeast, atMost, below }: ExpectedRange) =>
  measured >= (atLeast ?? Number.NEGATIVE_INFINITY) &&
  measured <= (atMost ?? Number.POSITIVE_INFINITY) &&
  measured < (below ?? Number.POSITIVE_INFINITY);

const isWhole = ({ measured, expected, place }: Violation, weeks: number) =>
  Number.isFinite(measured) &&
  Object.values(expected).length > 0 &&
  Object.values(expected).every(Number.isFinite) &&
  !isInside(measured, expected) &&
  (place.week === null || (place.week >= 1 && place.week <= weeks));

const findingsIn = ({ plan, athlete }: WrittenPlan) =>
  QUALITY_CHECKS.flatMap((check) => {
    const outcome = check.run(plan, athlete, PROVISIONAL_THRESHOLDS);
    if (outcome.result !== "fail") return [];
    return outcome.violations.map((violation) => ({
      checkId: check.id,
      violation,
      isWhole: isWhole(violation, plan.weeks.length),
    }));
  });

describe("every finding has a week of the plan and a number outside its expected range", () => {
  it(
    "in the plans with a fault",
    () => {
      const findings = FAULTS.flatMap(({ cases }) =>
        cases.flatMap(({ broken }) => findingsIn(broken)),
      );
      expect(findings.length).toBeGreaterThan(FAULTS.length);
      expect(findings.filter((each) => !each.isWhole)).toEqual([]);
    },
    HANG_LIMIT_MS,
  );

  it(
    "in today's plans for 300 random athletes",
    () => {
      const plans = plansForRandomAthletes(SEED, ATHLETES);
      expect(plans.length).toBeGreaterThan(ATHLETES / 2);
      expect(plans.flatMap(findingsIn).filter((each) => !each.isWhole)).toEqual([]);
    },
    HANG_LIMIT_MS,
  );
});
