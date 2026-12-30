import { datesOf } from "../civil-date.js";
import { blockedBy } from "../day-limits.js";
import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, undatedIn } from "../sessions.js";

export const blockedDays: PlanCheck = {
  id: "blocked-days",
  tier: "promise",
  safety: true,
  statement: "No ride is on a day the athlete blocked.",
  run: (plan, athlete) => {
    const blockedWeeks = plan.weeks.filter((week) =>
      datesOf(week).some((date) => blockedBy(athlete, date) !== null),
    );
    if (blockedWeeks.length === 0) return notApplicable("The athlete blocks no day of this plan.");
    const violations = datedSessionsOf(plan).flatMap(({ week, session, date }): Violation[] => {
      const source = blockedBy(athlete, date);
      if (source === null) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem: "the ride is on a day the athlete blocked",
          measured: 1,
          expected: { atMost: 0 },
          unit: "sessions",
          source,
        },
      ];
    });
    const needsADay = blockedWeeks.some((week) => undatedIn(week).length > 0);
    const compared = blockedWeeks.reduce((sum, week) => sum + week.sessions.length, 0);
    if (compared === 0 && violations.length === 0)
      return notApplicable("No ride is in a week with a blocked day.");
    return judged(violations, compared, needsADay ? "the day of each ride" : null);
  },
};
