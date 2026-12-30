import type { AthleteCard } from "../athlete.js";
import { datesOf, dayNumber, daysFrom } from "../civil-date.js";
import { eventDateIn, openDaysOf } from "../day-limits.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import { weeksWithoutPlacement } from "../placement.js";
import type { ScorecardPlan } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, ridesToPlace, sessionsOf, type PlacedSession } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";

interface PossibleDays {
  readonly undatedIn: number | null;
  readonly days: readonly number[];
}

function possibleDays(
  { week, session }: PlacedSession,
  plan: ScorecardPlan,
  athlete: AthleteCard,
): PossibleDays {
  if (session.date !== null) return { undatedIn: null, days: [dayNumber(session.date)] };
  const rides = ridesToPlace(week);
  const open = openDaysOf(week, athlete, eventDateIn(plan, athlete));
  const placeable = rides.includes(session) && rides.length <= open.length;
  return { undatedIn: week.number, days: (placeable ? open : datesOf(week)).map(dayNumber) };
}

function canBeTooClose(left: PossibleDays, right: PossibleDays, daysApart: number): boolean {
  const oneRideADay = left.undatedIn !== null && left.undatedIn === right.undatedIn;
  return left.days.some((day) =>
    right.days.some((other) => {
      const between = Math.abs(day - other);
      return between < daysApart && !(oneRideADay && between === 0);
    }),
  );
}

function someChoiceIsTooClose(
  hard: readonly PlacedSession[],
  plan: ScorecardPlan,
  athlete: AthleteCard,
  daysApart: number,
): boolean {
  const placed = hard.map((session) => possibleDays(session, plan, athlete));
  return placed.some((left, index) =>
    placed
      .slice(index + 1)
      .some(
        (right) =>
          (left.undatedIn !== null || right.undatedIn !== null) &&
          canBeTooClose(left, right, daysApart),
      ),
  );
}

function datedTooClose(plan: ScorecardPlan, thresholds: Thresholds): Violation[] {
  const { value, unit, source } = thresholds.promises.daysBetweenHardSessions;
  const hard = datedSessionsOf(plan).filter(
    ({ session }) => effortOf(session, thresholds) === "hard",
  );
  return hard.slice(1).flatMap((later, index): Violation[] => {
    const earlier = hard[index];
    const measured = daysFrom(earlier.date, later.date);
    if (measured >= value) return [];
    return [
      {
        place: sessionPlace(later.week, later.session),
        problem: `the hard session is too close to ${earlier.session.name} on ${earlier.date}`,
        measured,
        expected: { atLeast: value },
        unit,
        source,
      },
    ];
  });
}

function undatedWithoutRoom(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): Violation[] {
  const rules = { dayMinutes: false, daysWithoutHard: false, hardDaySpacing: true };
  return weeksWithoutPlacement(plan, athlete, thresholds, rules).map(
    ({ week, hardRides, roomFor }) => ({
      place: weekPlace(week),
      problem: "no choice of open days keeps the week's hard rides apart from every hard session",
      measured: hardRides,
      expected: { atMost: roomFor },
      unit: "sessions",
      source: thresholds.promises.daysBetweenHardSessions.source,
    }),
  );
}

export const hardDaySpacing: PlanCheck = {
  id: "hard-day-spacing",
  tier: "promise",
  safety: true,
  statement: "Hard sessions are never on the same day or on back-to-back days.",
  run: (plan, athlete, thresholds) => {
    const placed = sessionsOf(plan);
    const hard = placed.filter(({ session }) => effortOf(session, thresholds) === "hard");
    const unknown = placed.some(({ session }) => effortOf(session, thresholds) === "unknown");
    if (hard.length < 2 && !unknown)
      return notApplicable("The plan has fewer than two hard sessions.");
    const { value } = thresholds.promises.daysBetweenHardSessions;
    const violations = [
      ...datedTooClose(plan, thresholds),
      ...undatedWithoutRoom(plan, athlete, thresholds),
    ];
    const missing = unknown
      ? "the effort of a ride that has no steps"
      : someChoiceIsTooClose(hard, plan, athlete, value)
        ? "the day of each hard ride"
        : null;
    return judged(violations, Math.max(0, hard.length - 1), missing);
  },
};
