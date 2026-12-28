import { describe, expect, it } from "vitest";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import type { Violation } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { sampleAthletes } from "../athletes/random-athletes.js";

const SEED = 20_261_229;
const ATHLETES = 300;
const TIME_LIMIT_MS = 30_000;

describe("the quality checks on today's plans for 300 random athletes", () => {
  it(
    "give every finding a number, a week of the plan and an expected range",
    () => {
      const isWhole = ({ measured, expected, place }: Violation, weeks: number) =>
        Number.isFinite(measured) &&
        Object.values(expected).length > 0 &&
        Object.values(expected).every(Number.isFinite) &&
        (place.week === null || (place.week >= 1 && place.week <= weeks));
      let findings = 0;
      for (const input of sampleAthletes(SEED, ATHLETES)) {
        const draft = buildCreationDraft(input);
        if (draft.kind !== "draft") continue;
        const plan = planOf(draft);
        for (const check of QUALITY_CHECKS) {
          const outcome = check.run(plan, athleteCardOf(input), PROVISIONAL_THRESHOLDS);
          if (outcome.result !== "fail") continue;
          findings += outcome.violations.length;
          const broken = outcome.violations.filter((each) => !isWhole(each, plan.weeks.length));
          expect(broken, check.id).toEqual([]);
        }
      }
      expect(findings).toBeGreaterThan(ATHLETES);
    },
    TIME_LIMIT_MS,
  );
});
