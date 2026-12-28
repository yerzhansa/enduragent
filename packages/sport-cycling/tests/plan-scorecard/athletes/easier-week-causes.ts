import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { datesOf } from "../../../src/plan-scorecard/civil-date.js";
import { minutesLimitOn } from "../../../src/plan-scorecard/day-limits.js";
import { planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { minutesInWeek, minutesOf } from "../../../src/plan-scorecard/sessions.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";

export type EasierWeekCause =
  | "hard-ride-cap"
  | "long-ride-cap"
  | "fitness-test-before"
  | "fitness-test-inside"
  | "empty-week-before"
  | "athlete-limits";

export interface FailedPlan {
  readonly plan: ScorecardPlan;
  readonly athlete: AthleteCard;
  readonly input: CreationBuildInput;
}

interface TwoWeeks {
  readonly before: PlanWeek;
  readonly easier: PlanWeek;
}

interface Rebuilt {
  readonly plain: ScorecardPlan | null;
  readonly withoutTest: ScorecardPlan | null;
}

const PLANNER_HARD_RIDE_MINUTES = 90;
const PLANNER_SHORTEST_LONG_RIDE_MINUTES = 60;
const PLANNER_ROUNDS_DOWN_TO_MINUTES = 5;

const rebuiltPlans = new WeakMap<ScorecardPlan, Rebuilt>();

function rebuiltFrom({ plan, input }: FailedPlan): Rebuilt {
  const known = rebuiltPlans.get(plan);
  if (known !== undefined) return known;
  const overrides = {
    ...input.overrides,
    start: plan.weeks[0].start,
    ftp: { kind: "by-feel" },
  } as const;
  const build = (limits: CreationBuildInput["limits"]) => {
    const draft = buildCreationDraft({ ...input, limits, overrides });
    return draft.kind === "draft" ? planOf(draft) : null;
  };
  const rebuilt = { plain: build({ rules: [] }), withoutTest: build(input.limits) };
  rebuiltPlans.set(plan, rebuilt);
  return rebuilt;
}

function weeksAt(plan: ScorecardPlan | null, number: number): TwoWeeks | null {
  const before = plan?.weeks.at(number - 2);
  const easier = plan?.weeks.at(number - 1);
  return number < 2 || before === undefined || easier === undefined ? null : { before, easier };
}

const isPlanned = ({ role }: PlanSession) => role === "training" || role === "fitness-test";
const holdsTheTest = (week: PlanWeek) => week.sessions.some(({ role }) => role === "fitness-test");
const plannedIn = (week: PlanWeek) => week.sessions.filter(isPlanned);
const isHard = (session: PlanSession) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";
const isLighter = ({ before, easier }: TwoWeeks) => minutesInWeek(easier) < minutesInWeek(before);

function longestAllowedOn(week: PlanWeek, date: string | null, athlete: AthleteCard): number {
  const limits = (date === null ? datesOf(week) : [date])
    .map((day) => minutesLimitOn(athlete, day)?.minutes)
    .filter((minutes) => minutes !== undefined);
  return Math.min(athlete.longestRideMinutes, ...limits);
}

function cappedHardRidesIn(week: PlanWeek, plainWeek: PlanWeek): PlanSession[] {
  const isCapped = ({ minutes }: PlanSession) => minutes === PLANNER_HARD_RIDE_MINUTES;
  const hardWithoutLimits = plannedIn(plainWeek).filter((ride) => isHard(ride) && isCapped(ride));
  return plannedIn(week).filter(isCapped).slice(0, hardWithoutLimits.length);
}

function hardRideCapExplains(
  { before, easier }: TwoWeeks,
  plainBefore: PlanWeek,
  athlete: AthleteCard,
): boolean {
  const unused = cappedHardRidesIn(before, plainBefore)
    .map(({ date }) => longestAllowedOn(before, date, athlete) - PLANNER_HARD_RIDE_MINUTES)
    .reduce((sum, minutes) => sum + minutes, 0);
  const uncapped = Math.min(athlete.weeklyMinutesLimit, minutesInWeek(before) + unused);
  return !easier.sessions.some(isHard) && uncapped > minutesInWeek(easier);
}

function longRideCapExplains({ before, easier }: TwoWeeks, athlete: AthleteCard): boolean {
  const long = plannedIn(before);
  const endurance = plannedIn(easier);
  if (long.length !== 1 || endurance.length !== 1) return false;
  const halfOfTheWeek = (athlete.weeklyMinutesLimit - minutesInWeek(before) + minutesOf(long)) / 2;
  return (
    minutesOf(long) <= halfOfTheWeek &&
    minutesOf(endurance) < 2 * PLANNER_SHORTEST_LONG_RIDE_MINUTES
  );
}

function isOneRideWithoutTheLongRideCap(easier: PlanWeek, plainEasier: PlanWeek): boolean {
  const rides = plannedIn(easier);
  return (
    rides.length === 1 &&
    plannedIn(plainEasier).length === 1 &&
    minutesOf(rides) < 2 * PLANNER_SHORTEST_LONG_RIDE_MINUTES
  );
}

function isNoLongerThanWithoutLimits(easier: PlanWeek, plainEasier: PlanWeek): boolean {
  const planned = plannedIn(easier);
  const rounding = planned.length * PLANNER_ROUNDS_DOWN_TO_MINUTES;
  return minutesOf(planned) <= minutesInWeek(plainEasier) + rounding;
}

function capThatExplains(
  weeks: TwoWeeks,
  plainBefore: PlanWeek,
  athlete: AthleteCard,
): EasierWeekCause | null {
  if (longRideCapExplains(weeks, athlete)) return "long-ride-cap";
  return hardRideCapExplains(weeks, plainBefore, athlete) ? "hard-ride-cap" : null;
}

export function causeOfAnEasierWeek(number: number, failed: FailedPlan): EasierWeekCause | null {
  const { plain, withoutTest } = rebuiltFrom(failed);
  const [weeks, plainWeeks, testless] = [failed.plan, plain, withoutTest].map((plan) =>
    weeksAt(plan, number),
  );
  if (weeks === null || plainWeeks === null || testless === null) return null;

  const { before, easier } = weeks;
  if (isLighter(testless)) {
    if (holdsTheTest(easier)) return "fitness-test-inside";
    if (holdsTheTest(before)) return "fitness-test-before";
  }
  const sizeIsExplained =
    isNoLongerThanWithoutLimits(easier, plainWeeks.easier) ||
    (plannedIn(before).length === 0 && isOneRideWithoutTheLongRideCap(easier, plainWeeks.easier));
  if (!sizeIsExplained) return longRideCapExplains(weeks, failed.athlete) ? "long-ride-cap" : null;

  const limitsAreNeeded = isLighter(plainWeeks);
  const withoutLimits = { ...failed.athlete, rules: [] };
  if (!limitsAreNeeded && capThatExplains(plainWeeks, plainWeeks.before, withoutLimits) === null)
    return null;
  if (before.sessions.length === 0) return "empty-week-before";
  const cap = limitsAreNeeded ? null : capThatExplains(weeks, plainWeeks.before, failed.athlete);
  return cap ?? "athlete-limits";
}
