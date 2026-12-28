import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { sessionsOf } from "../sessions.js";

export const longestRide: PlanCheck = {
  id: "longest-ride",
  tier: "promise",
  safety: true,
  statement: "No ride is longer than the athlete's longest ride.",
  run: (plan, { longestRideMinutes }) => {
    const placed = sessionsOf(plan);
    if (placed.length === 0) return notApplicable("The plan has no rides.");
    const violations = placed.flatMap(({ week, session }): Violation[] => {
      if (session.minutes <= longestRideMinutes) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem: "the ride is longer than the athlete's longest ride",
          measured: session.minutes,
          expected: { atMost: longestRideMinutes },
          unit: "minutes",
          source: {
            kind: "athlete-answer",
            answer: `the longest ride is ${longestRideMinutes} minutes`,
          },
        },
      ];
    });
    return judged(violations, placed.length);
  },
};
