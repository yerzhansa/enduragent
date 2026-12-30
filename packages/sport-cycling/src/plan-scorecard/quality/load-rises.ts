import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { changePercent, exceeds, reaches, shownOutside, sum } from "./amounts.js";
import { isBackFromTimeOff } from "./recent-riding.js";
import { growsAbove, staysBelow, type Answer, type RideLoad } from "./load-range.js";
import { planFactsOf, STEPS_OF_EACH_RIDE, type WeekFacts } from "./plan-facts.js";
import { leastPercentThatFits, loadsInTheRoom } from "./what-fits.js";

interface Pair {
  readonly before: WeekFacts;
  readonly after: WeekFacts;
}

const growthOf = ({ before, after }: Pair) => changePercent(before.load, after.load);

const mostLoadOf = (rides: readonly RideLoad[]) => sum(rides.map(({ most }) => most));

function fitsAfter({ before, after }: Pair, percent: number, { quality }: Thresholds) {
  const { fitting, taken } = loadsInTheRoom(after.roomPerDay, before);
  const hasNoMoreRoom = taken.length > 0 || before.isAtHoursLimit;
  const mayLose = before.isAtHoursLimit ? 100 - quality.atHoursLimitFrom.value : 0;
  const growth = hasNoMoreRoom ? -mayLose : percent;
  const share = mostLoadOf(fitting) / mostLoadOf(before.rideLoads);
  return { fitting, growth, atLeast: share * (100 + growth) - 100 };
}

function withoutTheLimit({ before, after }: Pair, percent: number) {
  const { taken } = loadsInTheRoom(before.roomPerDay, after);
  const reference = [...before.rideLoads, ...taken];
  const share = mostLoadOf(reference) / mostLoadOf(before.rideLoads);
  return { reference, atMost: share * (100 + percent) - 100 };
}

function hasLessRidingButNoLessHardWork({ before, after }: Pair): Answer {
  const leastIn = ({ keySessions }: WeekFacts) =>
    sum(keySessions.map(({ hardMinutes }) => hardMinutes));
  const mostIn = (week: WeekFacts) => leastIn(week) + week.minutesOfUnclearRides;
  if (!exceeds(before.trainingMinutes, after.trainingMinutes) || mostIn(after) === 0) return "no";
  if (leastIn(after) > 0 && reaches(leastIn(after), mostIn(before))) return "yes";
  return reaches(mostIn(after), leastIn(before)) ? "unclear" : "no";
}

function startsTooLow(pair: Pair, percent: number, thresholds: Thresholds): Answer {
  const { fitting, growth } = fitsAfter(pair, percent, thresholds);
  const isBelow = staysBelow(fitting, pair.after.rideLoads, growth);
  const isExcused = hasLessRidingButNoLessHardWork(pair);
  if (isBelow === "no" || isExcused === "yes") return "no";
  return isExcused === "no" ? isBelow : "unclear";
}

function comesAfterALimitedWeek(
  start: WeekFacts,
  weeks: readonly WeekFacts[],
  { structure }: Thresholds,
): boolean {
  const index = weeks.indexOf(start);
  if (index === 0) return false;
  const loadingBefore = weeks.slice(0, index).filter(({ kind }) => kind === "loading");
  const fits = leastPercentThatFits(weeks[index - 1].roomPerDay, loadingBefore.at(-1) ?? start);
  return reaches(100 - fits, structure.lightWeekBelowLoading.value);
}

export const loadRises: PlanCheck = {
  id: "load-rises",
  tier: "quality",
  safety: false,
  statement:
    "Inside a block no loading week is lighter than the one before it, and each block starts 3 to 10 percent above the start of the block before it. A block may start lower when it has fewer minutes and at least as much hard work. When days off or limits leave a week less room than the other one, only the part that fits is compared. The week after one that fills the athlete's time may be up to 5 percent lighter, and is not compared when it fills that time too. A block is not compared when it starts right after a week that days off or limits leave at least 30 percent less room than a loading week needs, also when the plan meant that week to be easier. A week with nothing but the athlete's own group rides is not compared either. After time off only the weeks inside a block are compared.",
  run: (plan, athlete, thresholds) => {
    const { loadGrowthInBlockFrom, blockGrowthFrom, blockGrowthUpTo } = thresholds.quality;
    const { blocks, weeks } = planFactsOf(plan, athlete, thresholds);
    const isCompared = ({ before, after }: Pair) =>
      !(before.isAtHoursLimit && after.isAtHoursLimit) &&
      !(before.hasOnlyOwnRides || after.hasOnlyOwnRides);
    const inside = blocks
      .flatMap((block) => block.slice(1).map((after, index) => ({ before: block[index], after })))
      .filter(isCompared);
    const mayReturnToAnOldLoad = isBackFromTimeOff(athlete);
    const across = (mayReturnToAnOldLoad ? [] : blocks)
      .slice(1)
      .map((block, index) => ({ before: blocks[index][0], after: block[0] }))
      .filter(isCompared)
      .filter(({ before, after }) =>
        [before, after].every((start) => !comesAfterALimitedWeek(start, weeks, thresholds)),
      );
    if (inside.length + across.length === 0)
      return notApplicable(
        "No week can be compared, because the hours are full, the plan is too short, or days off or own rides take the weeks.",
      );
    const falls = inside.map((pair) => {
      const { value, unit, source } = loadGrowthInBlockFrom;
      const { fitting, growth, atLeast } = fitsAfter(pair, value, thresholds);
      return {
        answer: staysBelow(fitting, pair.after.rideLoads, growth),
        violation: {
          place: weekPlace(pair.after.week),
          problem: `the load falls from week ${pair.before.week.number}, in the same block`,
          ...shownOutside(growthOf(pair), { atLeast }),
          unit,
          source,
        },
      };
    });
    const starts = across.flatMap((pair) => {
      const { before, after } = pair;
      const { atLeast } = fitsAfter(pair, blockGrowthFrom.value, thresholds);
      const { reference, atMost } = withoutTheLimit(pair, blockGrowthUpTo.value);
      const tooHigh = before.isAtHoursLimit
        ? "no"
        : growsAbove(reference, after.rideLoads, blockGrowthUpTo.value);
      const growth = growthOf(pair);
      const start = `week ${before.week.number}, the start of the block before it`;
      const problem = exceeds(0, growth)
        ? `the load falls from ${start}`
        : `the load rises by too ${tooHigh === "yes" ? "large" : "small"} a share of the load of ${start}`;
      const violation = {
        place: weekPlace(after.week),
        problem,
        ...shownOutside(growth, { atLeast, atMost }),
        unit: blockGrowthFrom.unit,
        source: blockGrowthFrom.source,
      };
      return [startsTooLow(pair, blockGrowthFrom.value, thresholds), tooHigh].map((answer) => ({
        answer,
        violation,
      }));
    });
    const found = [...falls, ...starts];
    return judged(
      found.flatMap(({ answer, violation }): Violation[] => (answer === "yes" ? [violation] : [])),
      inside.length + across.length,
      found.some(({ answer }) => answer === "unclear") ? STEPS_OF_EACH_RIDE : null,
    );
  },
};
