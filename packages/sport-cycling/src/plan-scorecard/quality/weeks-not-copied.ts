import type { AthleteCard } from "../athlete.js";
import { hardSessionTypeOf } from "../hard-session-type.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanSession, PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, nearestIn, stepBetween, sum, weekList, type Range } from "./amounts.js";
import { isDoneBefore, isSameSession, plannedSessionsIn, type KeySession } from "./key-sessions.js";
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

function eachHasItsOwn<Item>(
  after: readonly Item[],
  before: readonly Item[],
  same: (earlier: Item, later: Item) => boolean,
): boolean {
  const [first, ...rest] = after;
  if (first === undefined) return true;
  return before.some(
    (candidate, index) =>
      same(candidate, first) &&
      eachHasItsOwn(
        rest,
        before.filter((_, other) => other !== index),
        same,
      ),
  );
}

function isCopy(before: WeekContent, after: WeekContent, thresholds: Thresholds): Answer {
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
    before.hardRides.length === after.hardRides.length &&
    eachHasItsOwn(after.hardRides, before.hardRides, sameHard);
  if (!isSame) return "no";
  return [...before.hardRides, ...after.hardRides].some((ride) => ride.isUnclear)
    ? "unclear"
    : "yes";
}

const mayBeKeySessions = ({ hardRides }: WeekContent) =>
  hardRides.filter((ride) => ride.isUnclear || ride.keySession !== null);

function repeatsKeySessions(
  before: WeekContent,
  after: WeekContent,
  thresholds: Thresholds,
): Answer {
  const [earlierRides, laterRides] = [mayBeKeySessions(before), mayBeKeySessions(after)];
  const isRepeat = (earlier: HardRide, later: HardRide) =>
    earlier.keySession !== null &&
    later.keySession !== null &&
    isDoneBefore(earlier.keySession, later.keySession, thresholds);
  if (eachHasItsOwn(laterRides, earlierRides, isRepeat)) return "yes";
  const known = laterRides.filter((ride) => !ride.isUnclear);
  const mayBeRepeat = (earlier: HardRide, later: HardRide) =>
    earlier.isUnclear || isRepeat(earlier, later);
  const isOpen = earlierRides.length > 0 && eachHasItsOwn(known, earlierRides, mayBeRepeat);
  return isOpen ? "unclear" : "no";
}

const repeats = (kind: "copies" | "repeats the key sessions of", weeks: readonly WeekContent[]) =>
  weeks.length === 0 ? [] : [`${kind} ${weekList(weeks.map(({ week }) => week.number))}`];

export const weeksNotCopied: PlanCheck = {
  id: "weeks-not-copied",
  tier: "quality",
  safety: false,
  statement:
    "No loading week copies an earlier loading week. Inside a block a copy has the same key sessions, the same easy minutes and the same longest easy ride, on any day. In a later block a week is a repeat when one earlier week had all of its key sessions, whatever the easy riding does. A session is new there when its dose or power moves, its rests are shorter or it comes later in the ride. Growth below 5 percent, a cut of up to 10 percent, and up to 3 easy minutes count as the same. So does work whose power moves by at most 2 points of FTP, as the mean of all minutes above endurance, also when steady intervals turn from sweet spot into threshold that way. Weeks without a planned key session are compared only inside their block, and a fitness test is no key session.",
  run: (plan, athlete, thresholds) => {
    const weeks = planFactsOf(plan, athlete, thresholds)
      .loading.map((facts) => contentOf(facts, athlete, thresholds))
      .filter(({ minutes }) => minutes > 0);
    const compared = weeks.flatMap((after, index) => {
      const answers = weeks.slice(0, index).flatMap((before) => {
        if (before.block === after.block)
          return [{ before, answer: isCopy(before, after, thresholds) }];
        return [before, after].some((week) => mayBeKeySessions(week).length === 0)
          ? []
          : [{ before, answer: repeatsKeySessions(before, after, thresholds) }];
      });
      const copied = answers.flatMap(({ before, answer }) => (answer === "yes" ? [before] : []));
      const inTheBlock = copied.filter(({ block }) => block === after.block);
      const inEarlierBlocks = copied.filter(({ block }) => block !== after.block);
      const weekBefore = answers.find(({ before }) => before === weeks[index - 1])?.before;
      return answers.length === 0
        ? []
        : [
            {
              after,
              inTheBlock,
              inEarlierBlocks,
              hasNeighbour: weekBefore?.block === after.block,
              copiesNeighbour: inTheBlock.some((week) => week === weekBefore),
              hasEarlierBlock: answers.some(({ before }) => before.block !== after.block),
              isOpen: answers.some(({ answer }) => answer === "unclear"),
            },
          ];
    });
    if (compared.length === 0)
      return notApplicable("The plan has no two loading weeks to compare.");
    const { value, unit, source } = thresholds.quality.copiesUpTo;
    const violations = compared.flatMap(({ after, inTheBlock, inEarlierBlocks }): Violation[] => {
      const measured = inTheBlock.length + inEarlierBlocks.length;
      if (measured <= value) return [];
      const problems = [
        ...repeats("copies", inTheBlock),
        ...repeats("repeats the key sessions of", inEarlierBlocks),
      ];
      return [
        {
          place: weekPlace(after.week),
          problem: `the week ${problems.join(" and ")}`,
          measured,
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    const missing = compared.some(({ isOpen }) => isOpen) ? STEPS_OF_HARD_RIDES : null;
    return withMeasures(judged(violations, compared.length, missing), {
      neighbours: compared.filter(({ hasNeighbour }) => hasNeighbour).length,
      copiesOfTheWeekBefore: compared.filter(({ copiesNeighbour }) => copiesNeighbour).length,
      comparedWithEarlierBlocks: compared.filter(({ hasEarlierBlock }) => hasEarlierBlock).length,
      repeatsOfEarlierBlocks: compared.filter(({ inEarlierBlocks }) => inEarlierBlocks.length > 0)
        .length,
    });
  },
};
