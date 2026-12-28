import type { AthleteCard } from "../athlete.js";
import { datesOf } from "../civil-date.js";
import { eventDateIn, minutesLimitOn, openDaysOf, type MinutesLimit } from "../day-limits.js";
import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanWeek, ScorecardPlan } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, undatedIn, type PlacedSession } from "../sessions.js";

interface Findings {
  readonly compared: number;
  readonly violations: readonly Violation[];
  readonly needsADay: boolean;
}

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

function onAnyDay(week: PlanWeek, athlete: AthleteCard, eventDate: string | null): Findings {
  const openDays = openDaysOf(week, athlete, eventDate);
  const limits = openDays
    .map((date) => minutesLimitOn(athlete, date))
    .filter((limit) => limit !== null)
    .sort((left, right) => right.minutes - left.minutes);
  const strictest = limits.at(-1);
  if (strictest === undefined) return { compared: 0, violations: [], needsADay: false };

  const loosest = limits.length === openDays.length ? limits.at(0) : undefined;
  const rides = undatedIn(week);
  return {
    compared: rides.length,
    violations: rides.flatMap((session) =>
      loosest !== undefined && session.minutes > loosest.minutes
        ? [
            tooLong(
              { week, session },
              "the ride is above the athlete's limit on every open day of the week",
              session.minutes,
              loosest,
            ),
          ]
        : [],
    ),
    needsADay: rides.some((session) => session.minutes > strictest.minutes),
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
      ...plan.weeks.map((week) => onAnyDay(week, athlete, eventDate)),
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
