import type { AthleteCard } from "../athlete.js";
import { datesOf } from "../civil-date.js";
import { eventDateIn, minutesLimitOn, openDaysOf, type MinutesLimit } from "../day-limits.js";
import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanWeek, ScorecardPlan } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, ridesToPlace, undatedOwnIn, type PlacedSession } from "../sessions.js";

interface Findings {
  readonly compared: number;
  readonly violations: readonly Violation[];
  readonly needsADay: boolean;
}

const NOTHING: Findings = { compared: 0, violations: [], needsADay: false };

function tooLong(
  { week, session }: PlacedSession,
  problem: string,
  measured: number,
  limit: MinutesLimit,
): Violation {
  return {
    place: sessionPlace(week, session),
    problem,
    measured,
    expected: { atMost: limit.minutes },
    unit: "minutes",
    source: limit.source,
  };
}

function onDates(plan: ScorecardPlan, athlete: AthleteCard): Findings {
  const minutesByDate = new Map<string, number>();
  const violations: Violation[] = [];
  let compared = 0;
  for (const placed of datedSessionsOf(plan)) {
    const total = (minutesByDate.get(placed.date) ?? 0) + placed.session.minutes;
    minutesByDate.set(placed.date, total);
    const limit = minutesLimitOn(athlete, placed.date);
    if (limit === null) continue;
    compared += 1;
    if (total > limit.minutes)
      violations.push(tooLong(placed, "the day is above the athlete's limit for it", total, limit));
  }
  return { compared, violations, needsADay: false };
}

function onOpenDays(week: PlanWeek, athlete: AthleteCard, eventDate: string | null): Findings {
  const openDays = openDaysOf(week, athlete, eventDate);
  const limits = openDays
    .map((date) => minutesLimitOn(athlete, date))
    .filter((limit) => limit !== null)
    .sort((left, right) => right.minutes - left.minutes);
  const strictest = limits.at(-1);
  const rides = ridesToPlace(week).sort((left, right) => right.minutes - left.minutes);
  if (strictest === undefined || rides.length === 0) return NOTHING;

  const withoutLimit = openDays.length - limits.length;
  const violations = rides.flatMap((session, index) => {
    const limit = limits.at(index - withoutLimit);
    if (index < withoutLimit || limit === undefined || session.minutes <= limit.minutes) return [];
    const where =
      index === 0
        ? "on every open day of the week"
        : "on every open day that the longer rides leave free";
    const problem = `the ride is above the athlete's limit ${where}`;
    return [tooLong({ week, session }, problem, session.minutes, limit)];
  });
  return {
    compared: rides.length,
    violations,
    needsADay: rides.length > openDays.length || rides[0].minutes > strictest.minutes,
  };
}

function ownWithoutADay(week: PlanWeek, athlete: AthleteCard): Findings {
  const dates = datesOf(week);
  const limits = dates
    .map((date) => minutesLimitOn(athlete, date))
    .filter((limit) => limit !== null)
    .sort((left, right) => right.minutes - left.minutes);
  const own = undatedOwnIn(week);
  const strictest = limits.at(-1);
  if (strictest === undefined || own.length === 0) return NOTHING;
  const loosest = limits.length === dates.length ? limits[0] : null;
  return {
    compared: own.length,
    violations: own.flatMap((session) =>
      loosest !== null && session.minutes > loosest.minutes
        ? [
            tooLong(
              { week, session },
              "the ride is above the athlete's limit on every day of the week",
              session.minutes,
              loosest,
            ),
          ]
        : [],
    ),
    needsADay: own.some(({ minutes }) => minutes > strictest.minutes),
  };
}

export const dayMinutes: PlanCheck = {
  id: "day-minutes",
  tier: "promise",
  safety: true,
  statement: "No day holds more minutes than the athlete allows on that day.",
  run: (plan, athlete) => {
    const limited = plan.weeks.some((week) =>
      datesOf(week).some((date) => minutesLimitOn(athlete, date) !== null),
    );
    if (!limited) return notApplicable("The athlete limits the minutes of no day in this plan.");
    const eventDate = eventDateIn(plan, athlete);
    const findings = [
      onDates(plan, athlete),
      ...plan.weeks.map((week) => onOpenDays(week, athlete, eventDate)),
      ...plan.weeks.map((week) => ownWithoutADay(week, athlete)),
    ];
    const compared = findings.reduce((sum, part) => sum + part.compared, 0);
    if (compared === 0) return notApplicable("No ride can fall on a day the athlete limits.");
    return judged(
      findings.flatMap((part) => part.violations),
      compared,
      findings.some((part) => part.needsADay) ? "the day of each ride" : null,
    );
  },
};
