import type { AthleteCard } from "../athlete.js";
import { hardSessionTypeOf } from "../hard-session-type.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanSession, PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, nearestIn, stepBetween, sum, weekList, type Range } from "./amounts.js";
import { isDoneBefore, isSameDose, plannedSessionsIn, type KeySession } from "./key-sessions.js";
import type { Answer } from "./load-range.js";
import { isUnclear, planFactsOf, STEPS_OF_HARD_RIDES, type WeekFacts } from "./plan-facts.js";
import { withMeasures } from "./with-measures.js";

interface HardRide {
  readonly minutes: number;
  readonly isUnclear: boolean;
  readonly keySession: KeySession | null;
}

interface WeekContent {
  readonly week: PlanWeek;
  readonly block: number | null;
  readonly hardRides: readonly HardRide[];
  readonly minutes: number;
  readonly easyMinutes: number;
  readonly longestEasyRide: number;
  readonly unknownRides: readonly number[];
}

type IsSameSession = (earlier: KeySession, later: KeySession, thresholds: Thresholds) => boolean;

function contentOf(facts: WeekFacts, athlete: AthleteCard, thresholds: Thresholds): WeekContent {
  const rides = plannedSessionsIn(facts.week, athlete);
  const isHard = (session: PlanSession) =>
    isUnclear(session, thresholds) || hardSessionTypeOf(session, thresholds) !== null;
  const easy = rides.filter((session) => !isHard(session)).map(({ minutes }) => minutes);
  return {
    week: facts.week,
    block: facts.block,
    hardRides: rides.filter(isHard).map((session) => ({
      minutes: session.minutes,
      isUnclear: isUnclear(session, thresholds),
      keySession: facts.keySessions.find((each) => each.session === session) ?? null,
    })),
    minutes: sum(rides.map(({ minutes }) => minutes)),
    easyMinutes: sum(easy),
    longestEasyRide: Math.max(0, ...easy),
    unknownRides: rides
      .filter((session) => effortOf(session, thresholds) === "unknown")
      .map(({ minutes }) => minutes),
  };
}

const easyMinutesIn = ({ easyMinutes, unknownRides }: WeekContent): Range => ({
  least: easyMinutes,
  most: easyMinutes + sum(unknownRides),
});

const longestEasyRideIn = ({ longestEasyRide, unknownRides }: WeekContent): Range => ({
  least: longestEasyRide,
  most: Math.max(longestEasyRide, ...unknownRides),
});

function pairUp<Item>(
  before: readonly Item[],
  after: readonly Item[],
  same: (earlier: Item, later: Item) => boolean,
): boolean {
  if (before.length !== after.length) return false;
  const [first, ...rest] = before;
  if (first === undefined) return true;
  return after.some(
    (candidate, index) =>
      same(first, candidate) &&
      pairUp(
        rest,
        after.filter((_, other) => other !== index),
        same,
      ),
  );
}

function isCopy(
  before: WeekContent,
  after: WeekContent,
  isSameSession: IsSameSession,
  thresholds: Thresholds,
): Answer {
  const same = (earlier: number, later: number) =>
    stepBetween(earlier, later, thresholds) === "same";
  const sameEasy = (earlier: number, later: number) =>
    same(earlier, later) ||
    !exceeds(Math.abs(later - earlier), thresholds.quality.smallEasyChangeUpTo.value);
  const sameHard = (earlier: HardRide, later: HardRide) => {
    if (earlier.isUnclear || later.isUnclear) return true;
    if (earlier.keySession !== null && later.keySession !== null)
      return isSameSession(earlier.keySession, later.keySession, thresholds);
    return earlier.keySession === later.keySession && same(earlier.minutes, later.minutes);
  };
  if (before.unknownRides.length > 0 || after.unknownRides.length > 0) {
    const mayBeSame = (rangeOf: (week: WeekContent) => Range) => {
      const closest = nearestIn(rangeOf(before), rangeOf(after).least);
      return sameEasy(closest, nearestIn(rangeOf(after), closest));
    };
    return mayBeSame(easyMinutesIn) && mayBeSame(longestEasyRideIn) ? "unclear" : "no";
  }
  const isSame =
    sameEasy(before.easyMinutes, after.easyMinutes) &&
    sameEasy(before.longestEasyRide, after.longestEasyRide) &&
    pairUp(before.hardRides, after.hardRides, sameHard);
  if (!isSame) return "no";
  return [...before.hardRides, ...after.hardRides].some((ride) => ride.isUnclear)
    ? "unclear"
    : "yes";
}

const hasHardWork = ({ hardRides }: WeekContent) =>
  hardRides.some((ride) => ride.isUnclear || ride.keySession !== null);

export const weeksNotCopied: PlanCheck = {
  id: "weeks-not-copied",
  tier: "quality",
  safety: false,
  statement:
    "No loading week copies an earlier loading week. A copy has the same key sessions, the same easy minutes and the same longest easy ride, on any day. Growth below 5 percent, a cut of up to 10 percent, and up to 3 easy minutes count as the same. In a later block a session is new when its power moves, its rests are shorter or it comes later in the ride, and weeks without a key session are compared only inside their block.",
  run: (plan, athlete, thresholds) => {
    const weeks = planFactsOf(plan, athlete, thresholds)
      .loading.map((facts) => contentOf(facts, athlete, thresholds))
      .filter(({ minutes }) => minutes > 0);
    const compared = weeks.flatMap((after, index) => {
      const answers = weeks.slice(0, index).flatMap((before) => {
        const isInTheBlock = before.block === after.block;
        if (!isInTheBlock && !(hasHardWork(before) && hasHardWork(after))) return [];
        const isSameSession = isInTheBlock ? isSameDose : isDoneBefore;
        return [{ before, answer: isCopy(before, after, isSameSession, thresholds) }];
      });
      const copied = answers.flatMap(({ before, answer }) => (answer === "yes" ? [before] : []));
      const weekBefore = weeks[index - 1];
      const copiesWeekBefore = copied.includes(weekBefore) && weekBefore.block === after.block;
      const isOpen = answers.some(({ answer }) => answer === "unclear");
      return answers.length === 0 ? [] : [{ after, copied, copiesWeekBefore, isOpen }];
    });
    if (compared.length === 0)
      return notApplicable("The plan has no two loading weeks to compare.");
    const { value, unit, source } = thresholds.quality.copiesUpTo;
    const violations = compared.flatMap(({ after, copied }): Violation[] => {
      if (copied.length <= value) return [];
      return [
        {
          place: weekPlace(after.week),
          problem: `the week copies ${weekList(copied.map(({ week }) => week.number))}`,
          measured: copied.length,
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    const missing = compared.some(({ isOpen }) => isOpen) ? STEPS_OF_HARD_RIDES : null;
    return withMeasures(judged(violations, compared.length, missing), {
      copiesOfTheWeekBefore: compared.filter(({ copiesWeekBefore }) => copiesWeekBefore).length,
    });
  },
};
