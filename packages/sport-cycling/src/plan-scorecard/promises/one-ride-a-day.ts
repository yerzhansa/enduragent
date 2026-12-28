import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf } from "../sessions.js";

export const oneRideADay: PlanCheck = {
  id: "one-ride-a-day",
  tier: "promise",
  safety: false,
  statement: "No day holds more than one ride.",
  run: (plan, _athlete, thresholds) => {
    const { value, unit, source } = thresholds.promises.mostRidesPerDay;
    const dated = datedSessionsOf(plan);
    if (dated.length === 0) return notApplicable("No ride has a date.");
    const ridesByDate = new Map<string, number>();
    const violations = dated.flatMap(({ week, session, date }): Violation[] => {
      const measured = (ridesByDate.get(date) ?? 0) + 1;
      ridesByDate.set(date, measured);
      if (measured <= value) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem: "the day already holds a ride",
          measured,
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    return judged(violations, dated.length);
  },
};
