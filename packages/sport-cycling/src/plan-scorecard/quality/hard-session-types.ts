import type { AthleteCard } from "../athlete.js";
import { datesOf, weekdayOf } from "../civil-date.js";
import { blockedBy, hardBlockedBy, minutesLimitOn } from "../day-limits.js";
import { judged, notApplicable, WHOLE_PLAN } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { PlanCheck } from "../result.js";
import { planFactsOf, STEPS_OF_HARD_RIDES } from "./plan-facts.js";

function leavesADayForHardRiding(plan: ScorecardPlan, athlete: AthleteCard): boolean {
  const { rideDays, maxHardSessionsPerWeek } = athlete;
  if (maxHardSessionsPerWeek === 0) return false;
  return plan.weeks
    .flatMap(datesOf)
    .some(
      (date) =>
        (rideDays.kind === "flexible" || rideDays.weekdays.includes(weekdayOf(date))) &&
        blockedBy(athlete, date) === null &&
        hardBlockedBy(athlete, date) === null &&
        minutesLimitOn(athlete, date)?.minutes !== 0,
    );
}

export const hardSessionTypes: PlanCheck = {
  id: "hard-session-types",
  tier: "quality",
  safety: false,
  statement: "A plan long enough for two phases has at least two kinds of key session.",
  run: (plan, athlete, thresholds) => {
    const { phasesFrom, fewestHardTypes } = thresholds.quality;
    if (plan.weeks.length < phasesFrom.value)
      return notApplicable(`The plan is shorter than ${phasesFrom.value} weeks.`);
    const { weeks } = planFactsOf(plan, athlete, thresholds);
    const types = [
      ...new Set(weeks.flatMap(({ keySessions }) => keySessions.map(({ type }) => type))),
    ];
    if (types.length === 0 && !leavesADayForHardRiding(plan, athlete))
      return notApplicable("The athlete's answers leave no day for hard riding.");
    if (types.length >= fewestHardTypes.value) return judged([], weeks.length);
    if (weeks.some(({ hasHardRideWithoutSteps }) => hasHardRideWithoutSteps))
      return judged([], weeks.length, STEPS_OF_HARD_RIDES);
    const { value, unit, source } = fewestHardTypes;
    return judged(
      [
        {
          place: WHOLE_PLAN,
          problem:
            types.length === 0
              ? "the plan has no key session"
              : `every key session is of one kind, ${types.join(", ")}`,
          measured: types.length,
          expected: { atLeast: value },
          unit,
          source,
        },
      ],
      weeks.length,
    );
  },
};
