import { blockedBy, eventDateIn, minutesLimitOn } from "../day-limits.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck } from "../result.js";

export const eventOnItsDay: PlanCheck = {
  id: "event-on-its-day",
  tier: "promise",
  safety: false,
  statement: "The plan holds the athlete's event once, on its date, unless that day is blocked.",
  run: (plan, athlete) => {
    const date = eventDateIn(plan, athlete);
    const week = plan.weeks.find(({ start, end }) => date !== null && start <= date && date <= end);
    if (date === null || week === undefined)
      return notApplicable("The athlete has no event inside this plan.");
    if (blockedBy(athlete, date) !== null || minutesLimitOn(athlete, date)?.minutes === 0)
      return notApplicable("The athlete blocked the day of the event.");
    const events = plan.weeks.flatMap(({ sessions }) =>
      sessions.filter(({ role }) => role === "event"),
    );
    const onTheDay = events.filter((event) => event.date === date).length;
    if (onTheDay === 1 && events.length === 1) return judged([], 1);
    return judged(
      [
        {
          place: weekPlace(week),
          problem:
            onTheDay === 1
              ? "the plan holds events the athlete did not name"
              : `the event is not on ${date} exactly once`,
          measured: onTheDay === 1 ? events.length : onTheDay,
          expected: { atLeast: 1, atMost: 1 },
          unit: "sessions",
          source: { kind: "athlete-answer", answer: `the event is on ${date}` },
        },
      ],
      1,
    );
  },
};
