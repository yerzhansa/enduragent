import type { AthleteCard } from "../athlete.js";
import { DAYS_IN_A_WEEK } from "../civil-date.js";
import { judged, weekPlace } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { CheckResult, PlanCheck, Violation } from "../result.js";
import type { Threshold, Thresholds } from "../thresholds/index.js";
import { exceeds, reaches, shownOutside } from "./amounts.js";
import {
  raceWeeksOf,
  resultWithout,
  TAPER_KIND_OF,
  TAPER_KINDS,
  type RaceWeeks,
  type SevenDays,
  type TaperKind,
} from "./race-weeks.js";

interface CutRange {
  readonly from: Threshold;
  readonly upTo: Threshold;
}

function cutViolation(days: SevenDays, { from, upTo }: CutRange, when: string): Violation[] {
  const cut = days.percentBelowPeak;
  const fewest = ((100 - upTo.value) * days.percentThatFits) / 100;
  const atMost = 100 - Math.min(fewest, days.percentBeforeTheEvent);
  const atLeast = Math.min(from.value, 100 - days.percentOfOwnRides);
  const isTooSmall = !reaches(cut, atLeast);
  if (!isTooSmall && !exceeds(cut, atMost)) return [];
  return [
    {
      place: weekPlace(days.week),
      problem: `the 7 days ${when} cut too ${isTooSmall ? "few" : "many"} of the heaviest week's minutes`,
      ...shownOutside(cut, { atLeast, atMost }),
      unit: from.unit,
      source: from.source,
    },
  ];
}

function wrongCuts(kind: TaperKind, weeks: RaceWeeks, { quality }: Thresholds): Violation[] {
  const [weekBefore] = weeks.earlier;
  const last = cutViolation(
    weeks.raceWeek,
    kind === "short"
      ? { from: quality.shortEventCutFrom, upTo: quality.shortEventCutUpTo }
      : { from: quality.taperCutFrom, upTo: quality.taperCutUpTo },
    "up to the event",
  );
  if (kind !== "long" || weekBefore === undefined) return last;
  const first = { from: quality.longEventFirstCutFrom, upTo: quality.longEventFirstCutUpTo };
  return [...cutViolation(weekBefore, first, "before the race week"), ...last];
}

function longestTaper(kind: TaperKind, { quality }: Thresholds): Threshold {
  switch (kind) {
    case "short":
      return quality.shortEventTaperUpTo;
    case "day":
      return quality.dayEventTaperUpTo;
    case "long":
      return quality.longEventTaperUpTo;
  }
}

function lightWeeksUpToTheEvent(weeks: RaceWeeks, { structure }: Thresholds): SevenDays[] {
  const isLight = ({ percentBelowPeak }: SevenDays) =>
    reaches(percentBelowPeak, structure.lightWeekBelowLoading.value);
  const fromTheEventBack = [weeks.raceWeek, ...weeks.earlier];
  const heavy = fromTheEventBack.findIndex((days) => !isLight(days));
  return fromTheEventBack.slice(0, heavy === -1 ? undefined : heavy);
}

function tooLong(kind: TaperKind, weeks: RaceWeeks, thresholds: Thresholds): Violation[] {
  const lightWeekKeeps = 100 - thresholds.structure.lightWeekBelowLoading.value;
  const light = lightWeeksUpToTheEvent(weeks, thresholds).filter(
    ({ percentBelowPeak, percentThatFits }) =>
      percentThatFits > 0 &&
      reaches(percentBelowPeak, 100 - (lightWeekKeeps * percentThatFits) / 100),
  );
  const { value, unit, source } = longestTaper(kind, thresholds);
  const measured = light.length * DAYS_IN_A_WEEK;
  const first = light.at(-1);
  if (first === undefined || measured <= value) return [];
  return [
    {
      place: weekPlace(first.week),
      problem: "the easier days before the event start too early",
      measured,
      expected: { atMost: value },
      unit,
      source,
    },
  ];
}

function forTheEventsKind(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
  rule: (kind: TaperKind, weeks: RaceWeeks, thresholds: Thresholds) => Violation[],
): CheckResult {
  const weeks = raceWeeksOf(plan, athlete, thresholds);
  if (typeof weeks === "string") return resultWithout(weeks);
  if (athlete.eventType !== undefined)
    return judged(rule(TAPER_KIND_OF[athlete.eventType], weeks, thresholds), 1);
  const byKind = TAPER_KINDS.map((kind) => rule(kind, weeks, thresholds));
  if (byKind.every((violations) => violations.length > 0)) return judged(byKind[1], 1);
  return judged([], 1, byKind.every((violations) => violations.length === 0) ? null : EVENT_TYPE);
}

export const EVENT_TYPE = "the type of the event";

export const taperCut: PlanCheck = {
  id: "taper-cut",
  tier: "quality",
  safety: false,
  statement:
    "The 7 days up to the event have 40 to 60 percent fewer minutes than the heaviest week, 30 to 50 percent for a criterium or a time trial. An ultra or a stage race also has a first step of 15 to 35 percent. When days off or limits leave less room, the week may be lighter: it keeps 40 percent of what still fits, 50 for a criterium or a time trial and 65 in the first step, and no ride has to be on the day before the event. The cut may be smaller when the athlete's own group rides leave no more to cut.",
  run: (plan, athlete, thresholds) => forTheEventsKind(plan, athlete, thresholds, wrongCuts),
};

export const taperLength: PlanCheck = {
  id: "taper-length",
  tier: "quality",
  safety: false,
  statement:
    "The easier weeks before the event last at most 7 days for a criterium or a time trial, 14 for a road race, a gran fondo or a century and 21 for an ultra or a stage race. A week that only days off or limits make light does not count.",
  run: (plan, athlete, thresholds) => forTheEventsKind(plan, athlete, thresholds, tooLong),
};
