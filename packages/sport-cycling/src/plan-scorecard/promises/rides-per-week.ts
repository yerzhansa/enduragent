import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { athletesOwnIn, sessionsOf } from "../sessions.js";

export const ridesPerWeek: PlanCheck = {
  id: "rides-per-week",
  tier: "promise",
  safety: false,
  statement:
    "A week holds at most five rides; only the athlete's own group rides and event can make it more.",
  run: (plan, _athlete, thresholds) => {
    if (sessionsOf(plan).length === 0) return notApplicable("The plan has no rides.");
    const { value, unit, source } = thresholds.promises.mostRidesPerWeek;
    const violations = plan.weeks.flatMap((week): Violation[] => {
      const atMost = Math.max(value, athletesOwnIn(week));
      if (week.sessions.length <= atMost) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the week holds too many rides",
          measured: week.sessions.length,
          expected: { atMost },
          unit,
          source,
        },
      ];
    });
    return judged(violations, plan.weeks.length);
  },
};
