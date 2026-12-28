import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { changePercent, exceeds, reaches, shownPercent } from "./amounts.js";
import { isBackFromTimeOff } from "./first-week-fits.js";
import { planFactsOf, type WeekFacts } from "./plan-facts.js";

export const loadRamp: PlanCheck = {
  id: "load-ramp",
  tier: "quality",
  safety: true,
  statement:
    "A loading week carries at most 15 percent more load than the heaviest week before it, because a return to an earlier load is not growth.",
  run: (plan, athlete, thresholds) => {
    const { value, unit, source } = thresholds.quality.loadRampUpTo;
    const whole = planFactsOf(plan, athlete, thresholds).weeks.filter(
      ({ kind, isCutByDatedLimit }) => kind !== "empty" && !isCutByDatedLimit,
    );
    const pairs = whole.flatMap((week, index) => {
      if (index === 0 || week.kind !== "loading") return [];
      const heaviest = whole
        .slice(0, index)
        .reduce((most, earlier) => (earlier.load > most.load ? earlier : most));
      return [{ week, heaviest }];
    });
    if (pairs.length === 0)
      return notApplicable("No loading week comes after a week without days off.");
    const violations = pairs.flatMap(({ week, heaviest }): Violation[] => {
      const growth = changePercent(heaviest.load, week.load);
      if (!exceeds(growth, value)) return [];
      return [
        {
          place: weekPlace(week.week),
          problem: `the load jumps above week ${heaviest.week.number}, the heaviest week so far`,
          measured: shownPercent(growth),
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    return judged(violations, pairs.length);
  },
};

interface Pair {
  readonly before: WeekFacts;
  readonly after: WeekFacts;
}

const canGrow = ({ before, after }: Pair) =>
  !before.isAtHoursLimit && !before.isCutByDatedLimit && !after.isCutByDatedLimit;

const growthOf = ({ before, after }: Pair) => changePercent(before.load, after.load);

export const loadRises: PlanCheck = {
  id: "load-rises",
  tier: "quality",
  safety: false,
  statement:
    "Inside a block no loading week is lighter than the one before it, and each block starts 3 to 10 percent above the start of the block before it, unless the week before already fills the athlete's hours. After time off, only the weeks inside a block are compared.",
  run: (plan, athlete, thresholds) => {
    const { loadGrowthInBlockFrom, blockGrowthFrom, blockGrowthUpTo } = thresholds.quality;
    const { blocks } = planFactsOf(plan, athlete, thresholds);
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
    const falls = inside.flatMap((pair): Violation[] =>
      reaches(growthOf(pair), loadGrowthInBlockFrom.value)
        ? []
        : [
            {
              place: weekPlace(pair.after.week),
              problem: `the load falls below week ${pair.before.week.number} in the same block`,
              measured: shownPercent(growthOf(pair)),
              expected: { atLeast: loadGrowthInBlockFrom.value },
              unit: loadGrowthInBlockFrom.unit,
              source: loadGrowthInBlockFrom.source,
            },
          ],
    );
    const starts = across.flatMap((pair): Violation[] => {
      const growth = growthOf(pair);
      if (reaches(growth, blockGrowthFrom.value) && !exceeds(growth, blockGrowthUpTo.value))
        return [];
      return [
        {
          place: weekPlace(pair.after.week),
          problem: `the block starts at the wrong load against week ${pair.before.week.number}, the start of the block before it`,
          measured: shownPercent(growth),
          expected: { atLeast: blockGrowthFrom.value, atMost: blockGrowthUpTo.value },
          unit: blockGrowthFrom.unit,
          source: blockGrowthFrom.source,
        },
      ];
    });
    return judged([...falls, ...starts], inside.length + across.length);
  },
};
