import type { AthleteCard } from "../athlete.js";
import { effortOf, hardMinutesOf } from "../intensity.js";
import { judged, notApplicable, weekPlace, WHOLE_PLAN } from "../outcome.js";
import type { PlanSession } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Threshold, Thresholds } from "../thresholds/index.js";
import { exceeds, reaches, shownOutside, sum } from "./amounts.js";
import { trainingIn } from "./key-sessions.js";
import {
  leavesPlacesForHardRides,
  NO_PLACE_FOR_HARD_RIDES,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  type WeekFacts,
} from "./plan-facts.js";

interface EasyShare {
  readonly least: number;
  readonly most: number;
}

function easyMinutesOf(session: PlanSession, thresholds: Thresholds): EasyShare {
  if (session.steps !== null) {
    const easy = session.minutes - hardMinutesOf(session.steps, thresholds);
    return { least: easy, most: easy };
  }
  const isEasy = effortOf(session, thresholds) === "not-hard";
  return { least: isEasy ? session.minutes : 0, most: session.minutes };
}

function easyShareOf(
  weeks: readonly WeekFacts[],
  athlete: AthleteCard,
  thresholds: Thresholds,
): EasyShare {
  const rides = weeks.flatMap(({ week }) => trainingIn(week, athlete));
  const easy = rides.map((session) => easyMinutesOf(session, thresholds));
  const total = sum(rides.map(({ minutes }) => minutes));
  return {
    least: (sum(easy.map(({ least }) => least)) * 100) / total,
    most: (sum(easy.map(({ most }) => most)) * 100) / total,
  };
}

function rangeFor(
  loading: readonly WeekFacts[],
  { quality }: Thresholds,
): { readonly from: Threshold; readonly upTo: Threshold } {
  const minutes = sum(loading.map(({ trainingMinutes }) => trainingMinutes)) / loading.length;
  if (exceeds(minutes, quality.manyHoursAbove.value))
    return { from: quality.easyShareManyHoursFrom, upTo: quality.easyShareManyHoursUpTo };
  return reaches(minutes, quality.someHoursFrom.value)
    ? { from: quality.easyShareSomeHoursFrom, upTo: quality.easyShareSomeHoursUpTo }
    : { from: quality.easyShareFewHoursFrom, upTo: quality.easyShareFewHoursUpTo };
}

const loadingWeeks = (...args: Parameters<PlanCheck["run"]>) => planFactsOf(...args).loading;

export const easyRidesStayEasy: PlanCheck = {
  id: "easy-rides-stay-easy",
  tier: "quality",
  safety: false,
  statement:
    "In every loading week at least 55 percent of the time is easy under 6 hours a week, 70 percent up to 10 hours and 75 percent above. All time up to 75 percent of FTP counts as easy, warm-ups and rests included.",
  run: (plan, athlete, thresholds) => {
    const loading = loadingWeeks(plan, athlete, thresholds);
    if (loading.length === 0) return notApplicable("The plan has no loading week.");
    const { value, unit, source } = rangeFor(loading, thresholds).from;
    const shares = loading.map((facts) => ({
      facts,
      share: easyShareOf([facts], athlete, thresholds),
    }));
    const violations = shares.flatMap(({ facts, share }): Violation[] => {
      if (reaches(share.most, value)) return [];
      return [
        {
          place: weekPlace(facts.week),
          problem: "too little of the week's time is easy riding",
          ...shownOutside(share.most, { atLeast: value }),
          unit,
          source,
        },
      ];
    });
    const isUnclear = shares.some(({ share }) => !reaches(share.least, value));
    return judged(violations, loading.length, isUnclear ? STEPS_OF_HARD_RIDES : null);
  },
};

export const enoughHardWork: PlanCheck = {
  id: "enough-hard-work",
  tier: "quality",
  safety: false,
  statement:
    "Over all loading weeks at most 80 percent of the time is easy under 6 hours a week, 85 percent up to 10 hours and 95 percent above, when the athlete's answers leave a place for a planned hard ride. All time up to 75 percent of FTP counts as easy, warm-ups and rests included, while the source's range is for time below the first threshold.",
  run: (plan, athlete, thresholds) => {
    const loading = loadingWeeks(plan, athlete, thresholds);
    if (loading.length === 0) return notApplicable("The plan has no loading week.");
    if (!leavesPlacesForHardRides(loading, thresholds))
      return notApplicable(NO_PLACE_FOR_HARD_RIDES);
    const { value, unit, source } = rangeFor(loading, thresholds).upTo;
    const share = easyShareOf(loading, athlete, thresholds);
    if (!exceeds(share.least, value))
      return judged([], loading.length, exceeds(share.most, value) ? STEPS_OF_HARD_RIDES : null);
    return judged(
      [
        {
          place: WHOLE_PLAN,
          problem: "too much of the time in the loading weeks is easy riding",
          ...shownOutside(share.least, { atMost: value }),
          unit,
          source,
        },
      ],
      loading.length,
    );
  },
};
