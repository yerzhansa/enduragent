import { dateAfter, weekdayOf } from "../civil-date.js";
import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { countAthletesOwn, datedSessionsOf, undatedIn, type DatedSession } from "../sessions.js";

const mondayOf = (date: string) => dateAfter(date, 1 - weekdayOf(date));

function byMonday(sessions: readonly DatedSession[]): DatedSession[][] {
  const weeks = new Map<string, DatedSession[]>();
  for (const placed of sessions) {
    const monday = mondayOf(placed.date);
    weeks.set(monday, [...(weeks.get(monday) ?? []), placed]);
  }
  return [...weeks.values()];
}

export const ridesPerCalendarWeek: PlanCheck = {
  id: "rides-per-calendar-week",
  tier: "promise",
  safety: false,
  statement:
    "A week from Monday to Sunday holds at most five rides, so that an event can still be added.",
  run: (plan, athlete, thresholds) => {
    if (plan.weeks.every((week) => weekdayOf(week.start) === 1))
      return notApplicable("The plan's own weeks already run from Monday to Sunday.");
    const { value, unit, source } = thresholds.promises.mostRidesPerWeek;
    const calendarWeeks = byMonday(datedSessionsOf(plan));
    const needsADay = plan.weeks.some((week) => undatedIn(week).length > 0);
    if (calendarWeeks.length === 0 && !needsADay) return notApplicable("The plan has no rides.");
    const violations = calendarWeeks.flatMap((sessions): Violation[] => {
      const own = countAthletesOwn(
        sessions.map(({ session }) => session),
        athlete,
      );
      const atMost = Math.max(value, own);
      const extra = sessions.at(atMost);
      if (extra === undefined) return [];
      return [
        {
          place: sessionPlace(extra.week, extra.session),
          problem: `the week from Monday ${mondayOf(extra.date)} holds too many rides`,
          measured: sessions.length,
          expected: { atMost },
          unit,
          source,
        },
      ];
    });
    return judged(violations, calendarWeeks.length, needsADay ? "the day of each ride" : null);
  },
};
