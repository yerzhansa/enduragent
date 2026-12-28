import { daysFrom } from "../civil-date.js";
import { eventDateIn } from "../day-limits.js";
import { appPromise, judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, undatedIn } from "../sessions.js";

export const nothingAfterEvent: PlanCheck = {
  id: "nothing-after-event",
  tier: "promise",
  safety: false,
  statement: "The event is the last ride: nothing else is on its day or after it.",
  run: (plan, athlete) => {
    const eventDate = eventDateIn(plan, athlete);
    if (eventDate === null) return notApplicable("The athlete has no event inside this plan.");
    const others = datedSessionsOf(plan).filter(
      ({ session, date }) => session.role !== "event" || date !== eventDate,
    );
    const violations = others.flatMap(({ week, session, date }): Violation[] => {
      const measured = daysFrom(date, eventDate);
      if (measured >= 1) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem: "the ride is not before the event, counted in days before it",
          measured,
          expected: { atLeast: 1 },
          unit: "days",
          source: appPromise("creation-draft-body.test.ts"),
        },
      ];
    });
    const undatedWeeks = plan.weeks.filter((week) => undatedIn(week).length > 0);
    const needsADay = undatedWeeks.some((week) => week.end >= eventDate);
    const compared =
      others.length + undatedWeeks.reduce((sum, week) => sum + undatedIn(week).length, 0);
    if (compared === 0) return notApplicable("The plan holds no ride besides the event.");
    return judged(violations, compared, needsADay ? "the day of each ride" : null);
  },
};
