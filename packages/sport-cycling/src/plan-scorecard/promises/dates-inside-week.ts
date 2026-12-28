import { daysFrom } from "../civil-date.js";
import { appPromise, judged, notApplicable, sessionPlace } from "../outcome.js";
import { datedSessionsOf } from "../sessions.js";
import type { PlanCheck, Violation } from "../result.js";

export const datesInsideWeek: PlanCheck = {
  id: "dates-inside-week",
  tier: "promise",
  safety: false,
  statement: "Every session with a date is on a day of its own week.",
  run: (plan) => {
    const dated = datedSessionsOf(plan);
    if (dated.length === 0) return notApplicable("No session has a date.");
    const violations = dated.flatMap(({ week, session, date }): Violation[] => {
      const lastDay = daysFrom(week.start, week.end);
      const day = daysFrom(week.start, date);
      if (day >= 0 && day <= lastDay) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem: "the session is outside its week, counted in days after the week starts",
          measured: day,
          expected: { atLeast: 0, atMost: lastDay },
          unit: "days",
          source: appPromise("creation-draft-rules.test.ts"),
        },
      ];
    });
    return judged(violations, dated.length);
  },
};
