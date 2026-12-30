import type { AthleteCard } from "../athlete.js";
import { blockedBy, eventDateIn, minutesLimitOn } from "../day-limits.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { EvidenceSource, PlanCheck, Violation } from "../result.js";
import { sessionsOf, type PlacedSession } from "../sessions.js";

function answerOf({ goal }: AthleteCard): EvidenceSource {
  return {
    kind: "athlete-answer",
    answer: goal.kind === "event" ? `the event is on ${goal.date}` : "a plan without an event",
  };
}

function mayBeOn(date: string | null, { week, session }: PlacedSession): boolean {
  if (date === null) return false;
  return session.date === null ? week.start <= date && date <= week.end : session.date === date;
}

function missingFrom(
  plan: ScorecardPlan,
  date: string,
  athlete: AthleteCard,
  measured: number,
): Violation[] {
  return plan.weeks
    .filter(({ start, end }) => start <= date && date <= end)
    .slice(0, 1)
    .map((week) => ({
      place: weekPlace(week),
      problem: `the event is not on ${date} exactly once`,
      measured,
      expected: { atLeast: 1, atMost: 1 },
      unit: "sessions",
      source: answerOf(athlete),
    }));
}

export const eventOnItsDay: PlanCheck = {
  id: "event-on-its-day",
  tier: "promise",
  safety: false,
  statement:
    "The plan holds the athlete's event once, on its date, unless that day is blocked, and no other event.",
  run: (plan, athlete) => {
    const date = eventDateIn(plan, athlete);
    const blocked =
      date !== null &&
      (blockedBy(athlete, date) !== null || minutesLimitOn(athlete, date)?.minutes === 0);
    const events = sessionsOf(plan).filter(({ session }) => session.role === "event");
    if (events.length === 0 && date === null)
      return notApplicable("The athlete has no event inside this plan.");
    if (events.length === 0 && blocked)
      return notApplicable("The athlete blocked the day of the event.");

    const possible = events.filter((event) => mayBeOn(date, event));
    const others = events
      .filter((event) => !possible.includes(event))
      .map(({ week, session }): Violation => ({
        place: sessionPlace(week, session),
        problem: "the plan holds an event the athlete did not name",
        measured: 1,
        expected: { atMost: 0 },
        unit: "sessions",
        source: answerOf(athlete),
      }));
    const once = possible.length === 1 || (possible.length === 0 && blocked);
    const notOnce = date === null || once ? [] : missingFrom(plan, date, athlete, possible.length);
    const undated = possible.some(({ session }) => session.date === null);
    return judged(
      [...others, ...notOnce],
      Math.max(1, events.length),
      undated ? "the day of the event" : null,
    );
  },
};
