import type { AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { weekdayOf } from "../../../src/plan-scorecard/civil-date.js";
import type { PlanWeek } from "../../../src/plan-scorecard/plan.js";
import { planFactsOf, type WeekFacts } from "../../../src/plan-scorecard/quality/plan-facts.js";
import { weeksNotCopied } from "../../../src/plan-scorecard/quality/weeks-not-copied.js";
import type { CheckResult } from "../../../src/plan-scorecard/result.js";
import {
  PROVISIONAL_THRESHOLDS,
  type Thresholds,
} from "../../../src/plan-scorecard/thresholds/index.js";
import type { WrittenPlan } from "../plans/written-plan.js";

const { quality } = PROVISIONAL_THRESHOLDS;
const ANY_NUMBER_OF_COPIES: Thresholds = {
  ...PROVISIONAL_THRESHOLDS,
  quality: {
    ...quality,
    copiesUpTo: { ...quality.copiesUpTo, value: Number.POSITIVE_INFINITY },
  },
};

export const copyCheckThatNeverFails = ({ plan, athlete }: WrittenPlan): CheckResult =>
  weeksNotCopied.run(plan, athlete, ANY_NUMBER_OF_COPIES);

const withOneOwnRide = ({ week, trainingMinutes }: WeekFacts): PlanWeek => ({
  ...week,
  sessions: [
    {
      id: `own-ride-of-week-${week.number}`,
      name: "Own ride",
      role: "group-ride",
      date: week.start,
      minutes: trainingMinutes,
      steps: null,
      statedEffort: "easy",
      claimedPurpose: null,
    },
  ],
});

function comparingOnly(
  { plan, athlete }: WrittenPlan,
  weeks: readonly WeekFacts[],
  compared: readonly WeekFacts[],
): WrittenPlan {
  const ownRides = weeks.map(({ week, trainingMinutes }): AthleteRule => ({
    kind: "group-ride",
    weekday: weekdayOf(week.start),
    minutes: trainingMinutes,
    effort: "easy",
  }));
  return {
    athlete: { ...athlete, rules: [...athlete.rules, ...ownRides] },
    plan: {
      ...plan,
      weeks: weeks.map((facts) => (compared.includes(facts) ? facts.week : withOneOwnRide(facts))),
    },
  };
}

export function missingInputPerWeek(written: WrittenPlan): ReadonlyMap<number, string> {
  const { plan, athlete } = written;
  const { weeks, loading } = planFactsOf(plan, athlete, PROVISIONAL_THRESHOLDS);
  const lacksSteps = ({ minutesOfUnclearRides }: WeekFacts) => minutesOfUnclearRides > 0;
  return new Map(
    loading.flatMap((after, index) => {
      const missing = loading
        .slice(0, index)
        .filter((before) => lacksSteps(before) || lacksSteps(after))
        .map((before) => copyCheckThatNeverFails(comparingOnly(written, weeks, [before, after])))
        .find((outcome) => outcome.result === "not-measurable");
      return missing === undefined ? [] : [[after.week.number, missing.missing] as const];
    }),
  );
}
