import { DAYS_IN_A_WEEK } from "../civil-date.js";
import { loadOf } from "../intensity.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanSession, PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, shownPercent, sum } from "./amounts.js";
import { trainingIn } from "./key-sessions.js";
import { planFactsOf } from "./plan-facts.js";
import { DAY_OF_EACH_RIDE } from "./race-weeks.js";

function percentBetweenDays(sessions: readonly PlanSession[], thresholds: Thresholds): number {
  const loadPerDay = new Map<string, number>();
  for (const session of sessions) {
    const day = session.date ?? `a day of its own for ${session.id}`;
    loadPerDay.set(day, (loadPerDay.get(day) ?? 0) + loadOf(session, thresholds).load);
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
    const alike = loading
      .map(({ week }) => ({
        week,
        spread: percentBetweenDays(trainingIn(week, athlete), thresholds),
      }))
      .filter(({ spread }) => !reaches(spread, leastSpread));
    const isDated = (week: PlanWeek) => week.sessions.every(({ date }) => date !== null);
    const violations = alike
      .filter(({ week }) => isDated(week))
      .map(({ week, spread }): Violation => ({
        place: weekPlace(week),
        problem:
          "the days are too much alike; the difference between them is too small a part of the mean day",
        measured: shownPercent(spread),
        expected: { atLeast: leastSpread },
        unit: "percent",
        source,
      }));
    const isUnclear = alike.some(({ week }) => !isDated(week));
    return judged(violations, loading.length, isUnclear ? DAY_OF_EACH_RIDE : null);
  },
};
