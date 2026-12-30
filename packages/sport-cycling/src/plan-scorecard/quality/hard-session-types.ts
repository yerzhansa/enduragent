import { judged, notApplicable, notMeasurable, WHOLE_PLAN } from "../outcome.js";
import type { PlanCheck } from "../result.js";
import {
  holdsAnUnclearRide,
  leavesPlacesForHardRides,
  NO_PLACE_FOR_HARD_RIDES,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
} from "./plan-facts.js";

export const hardSessionTypes: PlanCheck = {
  id: "hard-session-types",
  tier: "quality",
  safety: false,
  statement:
    "A plan long enough for two phases has at least two kinds of key session, unless the athlete's answers and own hard rides leave no place for two.",
  run: (plan, athlete, thresholds) => {
    const { phasesFrom, fewestHardTypes } = thresholds.quality;
    if (plan.weeks.length < phasesFrom.value)
      return notApplicable(`The plan is shorter than ${phasesFrom.value} weeks.`);
    const { weeks } = planFactsOf(plan, athlete, thresholds);
    const types = [
      ...new Set(weeks.flatMap(({ keySessions }) => keySessions.map(({ type }) => type))),
    ];
    const { value, unit, source } = fewestHardTypes;
    if (types.length >= value) return judged([], weeks.length);
    if (!leavesPlacesForHardRides(weeks, thresholds, value))
      return notApplicable(NO_PLACE_FOR_HARD_RIDES);
    if (holdsAnUnclearRide(weeks)) return notMeasurable(STEPS_OF_HARD_RIDES);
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
