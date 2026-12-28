import type { AthleteCard } from "../athlete.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Threshold, Thresholds } from "../thresholds/index.js";
import { exceeds, shownPercent } from "./amounts.js";
import { planFactsOf, type WeekFacts } from "./plan-facts.js";

function longestRunFor(
  block: readonly WeekFacts[],
  { weeklyMinutesLimit }: AthleteCard,
  { quality }: Thresholds,
): Threshold {
  if (weeklyMinutesLimit <= quality.flatHoursUpTo.value && block[0].isAtHoursLimit)
    return quality.flatLoadingWeeksInARow;
  return block.every(({ hardTypes }) => hardTypes.length === 0)
    ? quality.easyLoadingWeeksInARow
    : quality.loadingWeeksInARow;
}

export const recoveryWeeksExist: PlanCheck = {
  id: "recovery-weeks-exist",
  tier: "quality",
  safety: false,
  statement:
    "An easier week, a taper or a week off comes after at most 3 loading weeks in a row, 4 without key sessions, or 6 for an athlete who rides the same few hours every week.",
  run: (plan, athlete, thresholds) => {
    const { blocks } = planFactsOf(plan, athlete, thresholds);
    if (blocks.length === 0) return notApplicable("The plan has no loading week.");
    if (plan.weeks.length <= thresholds.quality.loadingWeeksInARow.value)
      return notApplicable("The plan is too short to need an easier week.");
    const violations = blocks.flatMap((block): Violation[] => {
      const { value, unit, source } = longestRunFor(block, athlete, thresholds);
      const tooLate = block.find((_, index) => index >= value);
      if (tooLate === undefined) return [];
      return [
        {
          place: weekPlace(tooLate.week),
          problem: `no easier week has come since week ${block[0].week.number}`,
          measured: block.length,
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    return judged(violations, blocks.length);
  },
};

export const recoveryWeekDepth: PlanCheck = {
  id: "recovery-week-depth",
  tier: "quality",
  safety: false,
  statement:
    "An easier week is at most 55 percent lighter than the loading week before it, unless the athlete has days off in it.",
  run: (plan, athlete, thresholds) => {
    const { value, unit, source } = thresholds.quality.recoveryBelowLoadingUpTo;
    const { weeks, loading } = planFactsOf(plan, athlete, thresholds);
    const [firstLoading] = loading;
    const easier = weeks.filter(
      ({ week, kind, isCutByDatedLimit }) =>
        (kind === "recovery" || kind === "empty") &&
        !isCutByDatedLimit &&
        firstLoading !== undefined &&
        week.number > firstLoading.week.number,
    );
    if (easier.length === 0) return notApplicable("The plan has no easier week of its own.");
    const violations = easier.flatMap(({ week, percentBelowLoading }): Violation[] => {
      const lighter = percentBelowLoading ?? 100;
      if (!exceeds(lighter, value)) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the easier week drops too far below the loading week before it",
          measured: shownPercent(lighter),
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    return judged(violations, easier.length);
  },
};
