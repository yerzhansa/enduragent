import type { AthleteCard } from "../athlete.js";
import { holdsDate } from "../civil-date.js";
import { hardSessionTypeOf } from "../hard-session-type.js";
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
import { percentThatFits } from "./what-fits.js";

interface Run {
  readonly since: WeekFacts;
  readonly weeks: readonly WeekFacts[];
}

function runsIn(block: readonly WeekFacts[], { structure }: Thresholds): Run[] {
  const easierWeeks = block.flatMap(({ trainingMinutes, hasOnlyOwnRides }, index) => {
    if (hasOnlyOwnRides) return [index];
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
  thresholds: Thresholds,
): Threshold {
  const { quality } = thresholds;
  if (weeklyMinutesLimit <= quality.flatHoursUpTo.value && weeks[0].isAtHoursLimit)
    return quality.flatLoadingWeeksInARow;
  const holdsHardWork = weeks.some(({ week }) =>
    week.sessions.some(
      (session) =>
        session.role !== "fitness-test" && hardSessionTypeOf(session, thresholds) !== null,
    ),
  );
  return holdsHardWork ? quality.loadingWeeksInARow : quality.easyLoadingWeeksInARow;
}

export const recoveryWeeksExist: PlanCheck = {
  id: "recovery-weeks-exist",
  tier: "quality",
  safety: false,
  statement:
    "An easier week, a taper or a week off comes after at most 3 loading weeks in a row, 4 without key sessions or own hard rides, or 6 for an athlete who rides the same few hours every week. A week at least 30 percent lighter than the week before it is an easier week, also when it starts a lower load. A fitness test is no key session. A week with nothing but the athlete's own group rides is an easier week too, because the plan cannot make it lighter.",
  run: (plan, athlete, thresholds) => {
    const { blocks } = planFactsOf(plan, athlete, thresholds);
    if (blocks.length === 0) return notApplicable("The plan has no loading week.");
    if (plan.weeks.length <= thresholds.quality.loadingWeeksInARow.value)
      return notApplicable("The plan is too short to need an easier week.");
    const runs = blocks.flatMap((block) => runsIn(block, thresholds));
    if (runs.length === 0)
      return notApplicable("The plan has nothing but the athlete's own group rides.");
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
    "An easier week is at most 55 percent lighter than the loading week before it. When days off or limits leave less room, it is compared with the part of that loading week that still fits. The week of the event is no easier week.",
  run: (plan, athlete, thresholds) => {
    const { value, unit, source } = thresholds.quality.recoveryBelowLoadingUpTo;
    const { weeks, loading, eventDate } = planFactsOf(plan, athlete, thresholds);
    const easier = weeks.flatMap((facts) => {
      const { week, kind, percentBelowLoading } = facts;
      const before = loading.filter((each) => each.week.number < week.number).at(-1);
      const isEasier = kind === "recovery" || kind === "empty";
      if (!isEasier || before === undefined || holdsDate(week, eventDate)) return [];
      const fits = percentThatFits(facts, before);
      const atMost = 100 - ((100 - value) * fits) / 100;
      return fits > 0 ? [{ week, lighter: percentBelowLoading ?? 100, atMost }] : [];
    });
    if (easier.length === 0) return notApplicable("The plan has no easier week of its own.");
    const violations = easier.flatMap(({ week, lighter, atMost }): Violation[] => {
      if (!exceeds(lighter, atMost)) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the easier week cuts too many of the minutes of the loading week before it",
          ...shownOutside(lighter, { atMost }),
          unit,
          source,
        },
      ];
    });
    return judged(violations, easier.length);
  },
};
