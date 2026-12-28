import { DAYS_IN_A_WEEK } from "../civil-date.js";
import { loadOf } from "../intensity.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanSession, PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { reaches, shownOutside, sum } from "./amounts.js";
import { trainingIn } from "./key-sessions.js";
import { rideLoadOf } from "./load-range.js";
import { planFactsOf, STEPS_OF_HARD_RIDES } from "./plan-facts.js";
import { DAY_OF_EACH_RIDE } from "./race-weeks.js";

type LoadOf = (session: PlanSession) => number;

const PARTS_OF_THE_RANGE = [0, 0.25, 0.5, 0.75, 1];

function percentBetweenDays(sessions: readonly PlanSession[], loadOfRide: LoadOf): number {
  const loadPerDay = new Map<string, number>();
  for (const session of sessions) {
    const day = session.date ?? `a day of its own for ${session.id}`;
    loadPerDay.set(day, (loadPerDay.get(day) ?? 0) + loadOfRide(session));
  }
  const days = Math.max(DAYS_IN_A_WEEK, loadPerDay.size);
  const loads = [...loadPerDay.values()];
  const mean = sum(loads) / days;
  if (mean === 0) return 0;
  const spread = sum(loads.map((load) => (load - mean) ** 2)) + (days - loads.length) * mean ** 2;
  return (Math.sqrt(spread / days) * 100) / mean;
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
      const spreadWith = (loadOfRide: LoadOf) =>
        percentBetweenDays(trainingIn(week, athlete), loadOfRide);
      const spread = spreadWith((session) => loadOf(session, thresholds).load);
      const isAlike = !reaches(spread, leastSpread);
      const possible = PARTS_OF_THE_RANGE.map((part) =>
        spreadWith((session) => {
          const { least, most } = rideLoadOf(session, athlete, thresholds);
          return least + part * (most - least);
        }),
      );
      const isSure = possible.every((each) => !reaches(each, leastSpread) === isAlike);
      return { week, spread, isAlike, isSure };
    });
    const alike = weeks.filter(({ isAlike, isSure }) => isAlike && isSure);
    const isDated = (week: PlanWeek) => week.sessions.every(({ date }) => date !== null);
    const violations = alike
      .filter(({ week }) => isDated(week))
      .map(({ week, spread }): Violation => ({
        place: weekPlace(week),
        problem:
          "the days are too much alike; the standard deviation of their load is too small a share of the mean day",
        ...shownOutside(spread, { atLeast: leastSpread }),
        unit: "percent",
        source,
      }));
    const needsDays = alike.some(({ week }) => !isDated(week));
    const needsSteps = weeks.some(({ isSure }) => !isSure);
    const missing = needsDays ? DAY_OF_EACH_RIDE : needsSteps ? STEPS_OF_HARD_RIDES : null;
    return judged(violations, loading.length, missing);
  },
};
