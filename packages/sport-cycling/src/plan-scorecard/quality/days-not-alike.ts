import { DAYS_IN_A_WEEK } from "../civil-date.js";
import { loadOf } from "../intensity.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanSession } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { nearestIn, reaches, shownOutside, sum, type Range } from "./amounts.js";
import { trainingIn } from "./key-sessions.js";
import { rideLoadOf } from "./load-range.js";
import { planFactsOf, STEPS_OF_EACH_RIDE } from "./plan-facts.js";
import { DAY_OF_EACH_RIDE } from "./race-weeks.js";

function perDay(
  sessions: readonly PlanSession[],
  loadOfRide: (session: PlanSession) => number,
): number[] {
  const loadPerDay = new Map<string, number>();
  for (const session of sessions) {
    const day = session.date ?? `a day of its own for ${session.id}`;
    loadPerDay.set(day, (loadPerDay.get(day) ?? 0) + loadOfRide(session));
  }
  return [...loadPerDay.values()];
}

function percentBetweenDays(loads: readonly number[]): number {
  const days = Math.max(DAYS_IN_A_WEEK, loads.length);
  const mean = sum(loads) / days;
  if (mean === 0) return 0;
  const spread = sum(loads.map((load) => (load - mean) ** 2)) + (days - loads.length) * mean ** 2;
  return (Math.sqrt(spread / days) * 100) / mean;
}

function smallestSpread(days: readonly Range[]): number {
  const spreadAt = (level: number) => percentBetweenDays(days.map((day) => nearestIn(day, level)));
  const ends = days.flatMap(({ least, most }) => [least, most]);
  const bestAbove = ends.map((end) => {
    const fixed = days
      .filter(({ least, most }) => least > end || most <= end)
      .map((day) => nearestIn(day, end));
    const total = sum(fixed);
    return total === 0 ? end : sum(fixed.map((load) => load ** 2)) / total;
  });
  return Math.min(...[...ends, ...bestAbove].map(spreadAt));
}

function largestSpread(days: readonly Range[]): number {
  const corners = days.reduce<readonly (readonly number[])[]>(
    (chosen, { least, most }) =>
      [...new Set([least, most])].flatMap((load) => chosen.map((loads) => [...loads, load])),
    [[]],
  );
  return Math.max(...corners.map(percentBetweenDays));
}

export const daysNotAlike: PlanCheck = {
  id: "days-not-alike",
  tier: "quality",
  safety: false,
  statement:
    "The days of a loading week differ: the standard deviation of the daily load is at least half of its mean, which is a Foster monotony of at most 2.",
  run: (plan, athlete, thresholds) => {
    const { loading } = planFactsOf(plan, athlete, thresholds);
    if (loading.length === 0) return notApplicable("The plan has no loading week.");
    const { value: mostMonotony, source } = thresholds.quality.monotonyUpTo;
    const leastSpread = 100 / mostMonotony;
    const weeks = loading.map(({ week }) => {
      const rides = trainingIn(week, athlete);
      const loadsAt = (end: "least" | "most") =>
        perDay(rides, (session) => rideLoadOf(session, athlete, thresholds)[end]);
      const highest = loadsAt("most");
      const days = loadsAt("least").map((least, day) => ({ least, most: highest[day] }));
      const mayBeAlike = !reaches(smallestSpread(days), leastSpread);
      const isDated = week.sessions.every(({ date }) => date !== null);
      const isAlike = mayBeAlike && isDated && !reaches(largestSpread(days), leastSpread);
      const spread = percentBetweenDays(
        perDay(rides, (session) => loadOf(session, thresholds).load),
      );
      return { week, spread, mayBeAlike, isDated, isAlike };
    });
    const violations = weeks
      .filter(({ isAlike }) => isAlike)
      .map(({ week, spread }): Violation => ({
        place: weekPlace(week),
        problem:
          "the days are too much alike; the standard deviation of their load is too small a share of the mean day",
        ...shownOutside(spread, { atLeast: leastSpread }),
        unit: "percent",
        source,
      }));
    const needsDays = weeks.some(({ mayBeAlike, isDated }) => mayBeAlike && !isDated);
    const needsSteps = weeks.some(({ mayBeAlike, isAlike }) => mayBeAlike && !isAlike);
    const missing = needsDays ? DAY_OF_EACH_RIDE : needsSteps ? STEPS_OF_EACH_RIDE : null;
    return judged(violations, loading.length, missing);
  },
};
