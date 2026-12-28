import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { datesOf, weekdayOf } from "../../../src/plan-scorecard/civil-date.js";
import {
  blockedBy,
  groupRidesOn,
  hardBlockedBy,
  minutesLimitOn,
} from "../../../src/plan-scorecard/day-limits.js";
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
const PLANNER_EASIER_WEEK_SHARE = 0.7 / 1.15;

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

const holdsTheTest = (week: PlanWeek) => week.sessions.some(({ role }) => role === "fitness-test");
const isHard = (session: PlanSession) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";
const isLighter = ({ before, easier }: TwoWeeks) => minutesInWeek(easier) < minutesInWeek(before);

function hardRideCapExplains({ before, easier }: TwoWeeks, athlete: AthleteCard): boolean {
  const capped = before.sessions.filter(
    (ride) => isHard(ride) && ride.minutes === PLANNER_HARD_RIDE_MINUTES,
  );
  const lost = capped.length * (athlete.longestRideMinutes - PLANNER_HARD_RIDE_MINUTES);
  const uncapped = Math.min(athlete.weeklyMinutesLimit, minutesInWeek(before) + lost);
  return !easier.sessions.some(isHard) && uncapped > minutesInWeek(easier);
}

function longRideCapExplains({ before, easier }: TwoWeeks, athlete: AthleteCard): boolean {
  return (
    before.sessions.length === 1 &&
    easier.sessions.length === 1 &&
    minutesInWeek(before) <= athlete.weeklyMinutesLimit / 2 &&
    minutesInWeek(easier) < 2 * PLANNER_SHORTEST_LONG_RIDE_MINUTES
  );
}

function capThatExplains(weeks: TwoWeeks, athlete: AthleteCard): EasierWeekCause | null {
  if (longRideCapExplains(weeks, athlete)) return "long-ride-cap";
  return hardRideCapExplains(weeks, athlete) ? "hard-ride-cap" : null;
}

function isLongerThanItsShare(easier: PlanWeek, athlete: AthleteCard): boolean {
  const training = minutesOf(easier.sessions.filter(({ role }) => role === "training"));
  const share = Math.floor(athlete.weeklyMinutesLimit * PLANNER_EASIER_WEEK_SHARE);
  return training > Math.max(0, share - (minutesInWeek(easier) - training));
}

function isTouchedByALimit(week: PlanWeek, athlete: AthleteCard): boolean {
  const { rideDays } = athlete;
  return datesOf(week).some((date) => {
    const mayRide = rideDays.kind === "flexible" || rideDays.weekdays.includes(weekdayOf(date));
    const isClosed = blockedBy(athlete, date) !== null || hardBlockedBy(athlete, date) !== null;
    return (
      minutesLimitOn(athlete, date) !== null ||
      groupRidesOn(athlete, weekdayOf(date)).length > 0 ||
      (mayRide && isClosed)
    );
  });
}

export function causeOfAnEasierWeek(number: number, failed: FailedPlan): EasierWeekCause | null {
  const { plain, withoutTest } = rebuiltFrom(failed);
  const [weeks, plainWeeks, testless] = [failed.plan, plain, withoutTest].map((plan) =>
    weeksAt(plan, number),
  );
  if (weeks === null || plainWeeks === null || testless === null) return null;

  const { before, easier } = weeks;
  const { athlete } = failed;
  if (isLongerThanItsShare(easier, athlete)) return null;
  if (isLighter(testless)) {
    if (holdsTheTest(easier)) return "fitness-test-inside";
    if (holdsTheTest(before)) return "fitness-test-before";
  }
  const isEmptyBefore = before.sessions.length === 0;
  if (!isLighter(plainWeeks) && !isEmptyBefore) return capThatExplains(plainWeeks, athlete);
  if (!isTouchedByALimit(before, athlete)) return null;
  return isEmptyBefore ? "empty-week-before" : "athlete-limits";
}
