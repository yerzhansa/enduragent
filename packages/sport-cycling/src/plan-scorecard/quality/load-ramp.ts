import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { changePercent, exceeds, reaches, shownOutside, sum } from "./amounts.js";
import { isBackFromTimeOff } from "./first-week-fits.js";
import { growsAbove, staysBelow, type Answer } from "./load-range.js";
import { planFactsOf, STEPS_OF_HARD_RIDES, type WeekFacts } from "./plan-facts.js";
import { isCutAgainst } from "./room.js";

const LOAD_AFTER_NO_RIDES = "the load the athlete can carry after weeks without rides";

export const loadRamp: PlanCheck = {
  id: "load-ramp",
  tier: "quality",
  safety: true,
  statement:
    "A loading week carries at most 15 percent more load than the heaviest of the 4 weeks before it. A return to the load of one of those weeks is not a jump, and a week that days off or limits keep low counts as the low week it is.",
  run: (plan, athlete, thresholds) => {
    const { loadRampUpTo, loadRampLooksBack } = thresholds.quality;
    const { value, unit, source } = loadRampUpTo;
    const { weeks } = planFactsOf(plan, athlete, thresholds);
    const firstRidden = weeks.findIndex(({ kind }) => kind !== "empty");
    const compared = weeks.flatMap((week, index) => {
      if (week.kind !== "loading" || index === firstRidden) return [];
      const before = weeks.slice(Math.max(0, index - loadRampLooksBack.value), index);
      const heaviest = before.reduce((most, each) => (exceeds(each.load, most.load) ? each : most));
      const answers = before.map((each) => growsAbove(each.rideLoads, week.rideLoads, value));
      const jumps = answers.every((answer) => answer === "yes");
      return [{ week, heaviest, jumps, isUnclear: !jumps && !answers.includes("no") }];
    });
    if (compared.length === 0) return notApplicable("No loading week comes after another week.");
    const violations = compared.flatMap(({ week, heaviest, jumps }): Violation[] => {
      if (!jumps || heaviest.load === 0) return [];
      return [
        {
          place: weekPlace(week.week),
          problem: `the load rises by too large a share of the load of week ${heaviest.week.number}, the heaviest of the ${loadRampLooksBack.value} weeks before it`,
          ...shownOutside(changePercent(heaviest.load, week.load), { atMost: value }),
          unit,
          source,
        },
      ];
    });
    const comesAfterNoRides = compared.some(({ heaviest }) => heaviest.load === 0);
    const missing = compared.some(({ isUnclear }) => isUnclear)
      ? STEPS_OF_HARD_RIDES
      : comesAfterNoRides
        ? LOAD_AFTER_NO_RIDES
        : null;
    return judged(violations, compared.length, missing);
  },
};

interface Pair {
  readonly before: WeekFacts;
  readonly after: WeekFacts;
}

const growthOf = ({ before, after }: Pair) => changePercent(before.load, after.load);

function hasLessRidingButNoLessHardWork({ before, after }: Pair): Answer {
  const leastIn = ({ keySessions }: WeekFacts) =>
    sum(keySessions.map(({ hardMinutes }) => hardMinutes));
  const mostIn = (week: WeekFacts) => leastIn(week) + week.minutesOfUnclearRides;
  if (!exceeds(before.trainingMinutes, after.trainingMinutes) || mostIn(after) === 0) return "no";
  if (leastIn(after) > 0 && reaches(leastIn(after), mostIn(before))) return "yes";
  return reaches(mostIn(after), leastIn(before)) ? "unclear" : "no";
}

function startsTooLow(pair: Pair, percent: number): Answer {
  const isBelow = staysBelow(pair.before.rideLoads, pair.after.rideLoads, percent);
  const isExcused = hasLessRidingButNoLessHardWork(pair);
  if (isBelow === "no" || isExcused === "yes") return "no";
  return isExcused === "no" ? isBelow : "unclear";
}

export const loadRises: PlanCheck = {
  id: "load-rises",
  tier: "quality",
  safety: false,
  statement:
    "Inside a block no loading week is lighter than the one before it, and each block starts 3 to 10 percent above the start of the block before it. A block may start lower when it has fewer minutes and at least as much hard work. Weeks that already fill the athlete's time, or that days off or limits cut, are not compared, and after time off only the weeks inside a block are.",
  run: (plan, athlete, thresholds) => {
    const { loadGrowthInBlockFrom, blockGrowthFrom, blockGrowthUpTo } = thresholds.quality;
    const { blocks } = planFactsOf(plan, athlete, thresholds);
    const canGrow = ({ before, after }: Pair) =>
      !before.isAtHoursLimit &&
      !isCutAgainst(after.week, before.week, athlete) &&
      !isCutAgainst(before.week, after.week, athlete);
    const inside = blocks
      .flatMap((block) => block.slice(1).map((after, index) => ({ before: block[index], after })))
      .filter(canGrow);
    const mayReturnToAnOldLoad = isBackFromTimeOff(athlete);
    const across = (mayReturnToAnOldLoad ? [] : blocks)
      .slice(1)
      .map((block, index) => ({ before: blocks[index][0], after: block[0] }))
      .filter(canGrow);
    if (inside.length + across.length === 0)
      return notApplicable(
        "No week can grow, because the hours are full or the plan is too short.",
      );
    const falls = inside.map((pair) => ({
      answer: staysBelow(pair.before.rideLoads, pair.after.rideLoads, loadGrowthInBlockFrom.value),
      violation: {
        place: weekPlace(pair.after.week),
        problem: `the load falls from week ${pair.before.week.number}, in the same block`,
        ...shownOutside(growthOf(pair), { atLeast: loadGrowthInBlockFrom.value }),
        unit: loadGrowthInBlockFrom.unit,
        source: loadGrowthInBlockFrom.source,
      },
    }));
    const starts = across.flatMap((pair) => {
      const { before, after } = pair;
      const answers = [
        startsTooLow(pair, blockGrowthFrom.value),
        growsAbove(before.rideLoads, after.rideLoads, blockGrowthUpTo.value),
      ];
      const violation = {
        place: weekPlace(after.week),
        problem: `the load rises by too ${answers[1] === "yes" ? "large" : "small"} a share of the load of week ${before.week.number}, the start of the block before it`,
        ...shownOutside(growthOf(pair), {
          atLeast: blockGrowthFrom.value,
          atMost: blockGrowthUpTo.value,
        }),
        unit: blockGrowthFrom.unit,
        source: blockGrowthFrom.source,
      };
      return answers.map((answer) => ({ answer, violation }));
    });
    const found = [...falls, ...starts];
    return judged(
      found.flatMap(({ answer, violation }): Violation[] => (answer === "yes" ? [violation] : [])),
      inside.length + across.length,
      found.some(({ answer }) => answer === "unclear") ? STEPS_OF_HARD_RIDES : null,
    );
  },
};
