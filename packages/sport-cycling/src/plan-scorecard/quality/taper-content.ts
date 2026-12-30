import { effortOf } from "../intensity.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { isAthletesOwn } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, shownOutside, sum } from "./amounts.js";
import { keySessionsIn, plannedSessionsIn, type KeySession } from "./key-sessions.js";
import {
  holdsAnUnclearRide,
  isUnclear,
  NO_PLACE_FOR_HARD_RIDES,
  STEPS_OF_HARD_RIDES,
} from "./plan-facts.js";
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
      problem:
        "the key sessions of the race week are below the power of the last block, in percent of FTP",
      ...shownOutside(hardest, { atLeast: usual - value }),
      unit,
      source,
    },
  ];
}

export const taperKeepsIntensity: PlanCheck = {
  id: "taper-keeps-intensity",
  tier: "quality",
  safety: false,
  statement:
    "The 7 days up to the event keep a hard session at the power of the last block, or a hard ride of the athlete's own, unless the athlete's answers leave no place for one.",
  run: (plan, athlete, thresholds) => {
    const weeks = raceWeeksOf(plan, athlete, thresholds);
    if (typeof weeks === "string") return resultWithout(weeks);
    const lastBlock = weeks.loadingBefore.at(-1)?.block;
    const lastWeeks = weeks.loadingBefore.filter(({ block }) => block === lastBlock);
    const before = lastWeeks.flatMap(({ keySessions }) => keySessions);
    if (holdsAnUnclearRide(lastWeeks)) return notMeasurable(STEPS_OF_HARD_RIDES);
    if (before.length === 0) return notApplicable("The last block has no key session to keep.");
    const { raceWeek } = weeks;
    const days = { ...raceWeek.week, sessions: raceWeek.sessions };
    const kept = keySessionsIn(days, athlete, thresholds);
    const tooEasy = kept.length === 0 ? [] : powerViolation(raceWeek, kept, before, thresholds);
    if (kept.length > 0 && tooEasy.length === 0) return judged([], 1);
    if (plannedSessionsIn(days, athlete).some((session) => isUnclear(session, thresholds)))
      return notMeasurable(STEPS_OF_HARD_RIDES);
    if (kept.length > 0) return judged(tooEasy, 1);
    const ownEfforts = raceWeek.sessions
      .filter((session) => isAthletesOwn(session, athlete))
      .map((session) => effortOf(session, thresholds));
    if (ownEfforts.includes("hard")) return judged([], 1);
    if (ownEfforts.includes("unknown")) return notMeasurable(STEPS_OF_HARD_RIDES);
    if (raceWeek.placesForHardRides === 0) return notApplicable(NO_PLACE_FOR_HARD_RIDES);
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
    "The 7 days up to the event, with the event, have as many rides as a usual loading week, give or take one. When days off or limits leave fewer days to ride, those days count in place of the usual rides.",
  run: (plan, athlete, thresholds) => {
    const weeks = raceWeeksOf(plan, athlete, thresholds);
    if (typeof weeks === "string") return resultWithout(weeks);
    const { raceWeek } = weeks;
    const { value, unit, source } = thresholds.quality.taperRidesWithin;
    const usual = median(weeks.loadingBefore.map(({ week }) => week.sessions.length));
    const measured = raceWeek.sessions.length;
    const fewest = Math.min(usual, raceWeek.mostRides) - value;
    const isTooFew = measured < fewest;
    if (!isTooFew && measured <= usual + value) return judged([], 1);
    return judged(
      [
        {
          place: weekPlace(raceWeek.week),
          problem: `the 7 days up to the event have too ${isTooFew ? "few" : "many"} rides`,
          measured,
          expected: { ...(fewest > 0 ? { atLeast: fewest } : {}), atMost: usual + value },
          unit,
          source,
        },
      ],
      1,
    );
  },
};
