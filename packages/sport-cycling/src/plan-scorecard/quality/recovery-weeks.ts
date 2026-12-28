import type { AthleteCard } from "../athlete.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Threshold, Thresholds } from "../thresholds/index.js";
import { changePercent, exceeds, reaches, shownOutside } from "./amounts.js";
import {
  holdsAnUnclearRide,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  type WeekFacts,
} from "./plan-facts.js";
import { isCutAgainst } from "./room.js";

interface Run {
  readonly since: WeekFacts;
  readonly weeks: readonly WeekFacts[];
}

function runsIn(block: readonly WeekFacts[], { structure }: Thresholds): Run[] {
  const easierWeeks = block.flatMap(({ trainingMinutes }, index) => {
    if (index === 0) return [];
    const cut = -changePercent(block[index - 1].trainingMinutes, trainingMinutes);
    return reaches(cut, structure.lightWeekBelowLoading.value) ? [index] : [];
  });
  const starts = [0, ...easierWeeks.map((index) => index + 1)];
  return starts.flatMap((start, run) => {
    const weeks = block.slice(start, easierWeeks[run]);
    return weeks.length === 0 ? [] : [{ since: block[Math.max(0, start - 1)], weeks }];
  });
}

function longestRunFor(
  weeks: readonly WeekFacts[],
  { weeklyMinutesLimit }: AthleteCard,
  { quality }: Thresholds,
): Threshold {
  if (weeklyMinutesLimit <= quality.flatHoursUpTo.value && weeks[0].isAtHoursLimit)
    return quality.flatLoadingWeeksInARow;
  return weeks.every(({ hardTypes }) => hardTypes.length === 0)
    ? quality.easyLoadingWeeksInARow
    : quality.loadingWeeksInARow;
}

export const recoveryWeeksExist: PlanCheck = {
  id: "recovery-weeks-exist",
  tier: "quality",
  safety: false,
  statement:
    "An easier week, a taper or a week off comes after at most 3 loading weeks in a row, 4 without key sessions, or 6 for an athlete who rides the same few hours every week. A week at least 30 percent lighter than the week before it is an easier week, also when it starts a lower load.",
  run: (plan, athlete, thresholds) => {
    const { blocks } = planFactsOf(plan, athlete, thresholds);
    if (blocks.length === 0) return notApplicable("The plan has no loading week.");
    if (plan.weeks.length <= thresholds.quality.loadingWeeksInARow.value)
      return notApplicable("The plan is too short to need an easier week.");
    const runs = blocks.flatMap((block) => runsIn(block, thresholds));
    const violations = runs.flatMap(({ since, weeks }): Violation[] => {
      const { value, unit, source } = longestRunFor(weeks, athlete, thresholds);
      const tooLate = weeks.at(value);
      if (tooLate === undefined) return [];
      return [
        {
          place: weekPlace(tooLate.week),
          problem: `too many loading weeks in a row, with no easier week since week ${since.week.number}`,
          measured: weeks.length,
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    const { easyLoadingWeeksInARow, loadingWeeksInARow } = thresholds.quality;
    const isUnclear = runs.some(
      ({ weeks }) =>
        weeks.length > loadingWeeksInARow.value &&
        holdsAnUnclearRide(weeks) &&
        longestRunFor(weeks, athlete, thresholds) === easyLoadingWeeksInARow,
    );
    return judged(violations, runs.length, isUnclear ? STEPS_OF_HARD_RIDES : null);
  },
};

export const recoveryWeekDepth: PlanCheck = {
  id: "recovery-week-depth",
  tier: "quality",
  safety: false,
  statement:
    "An easier week is at most 55 percent lighter than the loading week before it, unless days off or limits cut it.",
  run: (plan, athlete, thresholds) => {
    const { value, unit, source } = thresholds.quality.recoveryBelowLoadingUpTo;
    const { weeks, loading } = planFactsOf(plan, athlete, thresholds);
    const easier = weeks.filter(({ week, kind, roomPerDay }) => {
      const before = loading.filter((each) => each.week.number < week.number).at(-1);
      return (
        (kind === "recovery" || kind === "empty") &&
        before !== undefined &&
        !isCutAgainst(roomPerDay, before)
      );
    });
    if (easier.length === 0) return notApplicable("The plan has no easier week of its own.");
    const violations = easier.flatMap(({ week, percentBelowLoading }): Violation[] => {
      const lighter = percentBelowLoading ?? 100;
      if (!exceeds(lighter, value)) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the easier week cuts too many of the minutes of the loading week before it",
          ...shownOutside(lighter, { atMost: value }),
          unit,
          source,
        },
      ];
    });
    return judged(violations, easier.length);
  },
};
