import { weekdayName, weekdayOf } from "../civil-date.js";
import { groupRidesOn } from "../day-limits.js";
import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, undatedIn } from "../sessions.js";

export const usableDays: PlanCheck = {
  id: "usable-days",
  tier: "promise",
  safety: false,
  statement:
    "Every ride is on one of the athlete's ride days; the event and the athlete's own group rides keep their day.",
  run: (plan, athlete) => {
    const { rideDays } = athlete;
    if (rideDays.kind === "flexible") return notApplicable("The athlete's ride days are flexible.");
    const placed = datedSessionsOf(plan).filter(({ session }) => session.role !== "event");
    const answer = `ride days are ${[...rideDays.weekdays]
      .sort((left, right) => left - right)
      .map(weekdayName)
      .join(", ")}`;
    const violations = placed.flatMap(({ week, session, date }): Violation[] => {
      const weekday = weekdayOf(date);
      const ownDay = session.role === "group-ride" && groupRidesOn(athlete, weekday).length > 0;
      if (ownDay || rideDays.weekdays.includes(weekday)) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem: `the ride is on a ${weekdayName(weekday)}, which is not a ride day`,
          measured: 1,
          expected: { atMost: 0 },
          unit: "sessions",
          source: { kind: "athlete-answer", answer },
        },
      ];
    });
    const needsADay = plan.weeks.some((week) => undatedIn(week).length > 0);
    if (placed.length === 0 && !needsADay) return notApplicable("The plan has no rides to place.");
    return judged(violations, placed.length, needsADay ? "the day of each ride" : null);
  },
};
