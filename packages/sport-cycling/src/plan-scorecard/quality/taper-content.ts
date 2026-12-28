import { hardSessionTypeOf } from "../hard-session-type.js";
import { judged, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { isAthletesOwn } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, shownPercent, sum } from "./amounts.js";
import { keySessionsIn, type KeySession } from "./key-sessions.js";
import { withoutKeySessions } from "./plan-facts.js";
import { raceWeeksOf, resultWithout, type SevenDays } from "./race-weeks.js";

function meanTarget(sessions: readonly KeySession[]): number {
  const minutes = sum(sessions.map(({ hardMinutes }) => hardMinutes));
  return sum(sessions.map((each) => each.hardMinutes * each.targetPercent)) / minutes;
}

function powerViolation(
  raceWeek: SevenDays,
  kept: readonly KeySession[],
  before: readonly KeySession[],
  { quality }: Thresholds,
): Violation[] {
  const { value, unit, source } = quality.targetMovesAbove;
  const usual = meanTarget(before);
  const hardest = Math.max(...kept.map(({ targetPercent }) => targetPercent));
  if (!exceeds(usual - hardest, value)) return [];
  return [
    {
      place: weekPlace(raceWeek.week),
      problem: "the key sessions of the race week are below the power of the last block",
      measured: shownPercent(hardest),
      expected: { atLeast: shownPercent(usual - value) },
      unit,
      source,
    },
  ];
}

export const taperKeepsIntensity: PlanCheck = {
  id: "taper-keeps-intensity",
  tier: "quality",
  safety: false,
  statement: "The 7 days up to the event keep a hard session at the power of the last block.",
  run: (plan, athlete, thresholds) => {
    const weeks = raceWeeksOf(plan, athlete, thresholds);
    if (typeof weeks === "string") return resultWithout(weeks);
    const lastBlock = weeks.loadingBefore.at(-1)?.block;
    const lastWeeks = weeks.loadingBefore.filter(({ block }) => block === lastBlock);
    const before = lastWeeks.flatMap(({ keySessions }) => keySessions);
    if (before.length === 0)
      return withoutKeySessions(lastWeeks, "The last block has no key session to keep.");
    const { raceWeek } = weeks;
    const kept = keySessionsIn(
      { ...raceWeek.week, sessions: raceWeek.sessions },
      athlete,
      thresholds,
    );
    if (kept.length > 0) return judged(powerViolation(raceWeek, kept, before, thresholds), 1);
    const hasOtherHardRide = raceWeek.sessions.some((session) => {
      const type = hardSessionTypeOf(session, thresholds);
      return type === "not-stated" || (type !== null && isAthletesOwn(session, athlete));
    });
    if (hasOtherHardRide) return judged([], 1);
    return judged(
      [
        {
          place: weekPlace(raceWeek.week),
          problem: "the 7 days up to the event have no hard session",
          measured: 0,
          expected: { atLeast: 1 },
          unit: "sessions",
          source: thresholds.quality.taperRidesWithin.source,
        },
      ],
      1,
    );
  },
};

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

export const taperKeepsRides: PlanCheck = {
  id: "taper-keeps-rides",
  tier: "quality",
  safety: false,
  statement:
    "The 7 days up to the event, with the event, have as many rides as a usual loading week, give or take one.",
  run: (plan, athlete, thresholds) => {
    const weeks = raceWeeksOf(plan, athlete, thresholds);
    if (typeof weeks === "string") return resultWithout(weeks);
    const { raceWeek } = weeks;
    const { value, unit, source } = thresholds.quality.taperRidesWithin;
    const usual = median(weeks.loadingBefore.map(({ week }) => week.sessions.length));
    const measured = raceWeek.sessions.length;
    const isTooFew = measured < usual - value && !raceWeek.isCutByDatedLimit;
    if (!isTooFew && measured <= usual + value) return judged([], 1);
    return judged(
      [
        {
          place: weekPlace(raceWeek.week),
          problem: `the 7 days up to the event have too ${isTooFew ? "few" : "many"} rides`,
          measured,
          expected: { atLeast: usual - value, atMost: usual + value },
          unit,
          source,
        },
      ],
      1,
    );
  },
};
