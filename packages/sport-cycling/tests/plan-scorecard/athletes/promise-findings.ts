import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import {
  datesOf,
  dateAfter,
  DAYS_IN_A_WEEK,
  weekdayOf,
} from "../../../src/plan-scorecard/civil-date.js";
import { blockedBy, groupRidesOn, minutesLimitOn } from "../../../src/plan-scorecard/day-limits.js";
import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import type { Violation } from "../../../src/plan-scorecard/result.js";
import { isAthletesOwn } from "../../../src/plan-scorecard/sessions.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";

export interface FailedPlan {
  readonly plan: ScorecardPlan;
  readonly athlete: AthleteCard;
}

export interface PromiseFinding {
  readonly id: string;
  readonly checkId: string;
  readonly reason: string;
  readonly atMostPlans: number;
  readonly explains: (violation: Violation, failed: FailedPlan) => boolean;
  readonly example: CreationBuildInput;
}

const PLANNER_HARD_RIDE_MINUTES = 90;

function weekAt({ plan }: FailedPlan, number: number): PlanWeek | undefined {
  return plan.weeks.find((week) => week.number === number);
}

const isHard = (session: PlanSession) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";
const isHardGroupRide = (session: PlanSession) => session.role === "group-ride" && isHard(session);
const isTraining = (session: PlanSession) => session.role === "training";

function sessionNamed({ week, session }: Violation["place"], failed: FailedPlan) {
  return weekAt(failed, week)?.sessions.find(({ id }) => id === session?.id);
}

function hardSessionBefore(violation: Violation, failed: FailedPlan): PlanSession | undefined {
  const later = sessionNamed(violation.place, failed);
  return failed.plan.weeks
    .flatMap((week) => week.sessions)
    .filter((session) => isHard(session) && session.id !== later?.id)
    .filter(({ date }) => date !== null && later?.date !== null && later !== undefined)
    .filter(({ date }) => (date ?? "") <= (later?.date ?? ""))
    .sort((left, right) => (left.date ?? "").localeCompare(right.date ?? ""))
    .at(-1);
}

function fixedRidesOpeningTheNextWeek(violation: Violation, failed: FailedPlan): number {
  const date = violation.place.session?.date;
  if (date === undefined || date === null) return 0;
  const monday = dateAfter(date, 1 - weekdayOf(date));
  const sunday = dateAfter(monday, DAYS_IN_A_WEEK - 1);
  const nextWeek = failed.plan.weeks.find(({ start }) => monday < start && start <= sunday);
  return (nextWeek?.sessions ?? []).filter(
    (session) => isAthletesOwn(session) && session.date !== null && session.date <= sunday,
  ).length;
}

function hasALimitedDay(week: PlanWeek | undefined, athlete: AthleteCard): boolean {
  return (
    week !== undefined &&
    datesOf(week).some(
      (date) =>
        blockedBy(athlete, date) !== null ||
        minutesLimitOn(athlete, date) !== null ||
        groupRidesOn(athlete, weekdayOf(date)).length > 0,
    )
  );
}

function hasACappedHardSlot(week: PlanWeek | undefined): boolean {
  return (
    week !== undefined &&
    week.sessions.some(
      (session) =>
        isTraining(session) &&
        session.minutes === PLANNER_HARD_RIDE_MINUTES &&
        week.sessions.some((other) => other.minutes > session.minutes),
    )
  );
}

function input(
  fields: Pick<CreationBuildInput, "goal" | "week"> & Partial<CreationBuildInput>,
): CreationBuildInput {
  return {
    limits: { rules: [] },
    overrides: {},
    today: "1999-01-02",
    ftp: 250,
    firstDay: 1,
    fingerprintSource: null,
    ...fields,
  };
}

export const PROMISE_FINDINGS: readonly PromiseFinding[] = [
  {
    id: "easier-week-loses-the-hard-ride-cap",
    checkId: "easier-weeks-lighter",
    reason:
      "The planner caps a hard ride at 90 minutes and leaves the rest of the week's hours unused. The easier week has no hard ride, so its rides fill all of its hours and it can end up longer.",
    atMostPlans: 40,
    explains: ({ place }, failed) =>
      hasACappedHardSlot(weekAt(failed, place.week - 1)) &&
      weekAt(failed, place.week)?.sessions.some(isHard) === false,
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 11,
        longestWorkoutHours: 6.5,
        usableWeekdays: [2, 7],
        baseline: "regular",
      },
    }),
  },
  {
    id: "easier-week-of-one-ride-loses-the-long-ride-cap",
    checkId: "easier-weeks-lighter",
    reason:
      "With one ride a week the planner gives a long ride half of the week's hours. In the easier week half is under 60 minutes, so it plans an endurance ride instead, which has no such limit.",
    atMostPlans: 11,
    explains: ({ place }, failed) =>
      [place.week - 1, place.week].every(
        (number) => weekAt(failed, number)?.sessions.filter(isTraining).length === 1,
      ),
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 2.5,
        longestWorkoutHours: 2,
        usableWeekdays: [7],
        baseline: "occasional",
      },
    }),
  },
  {
    id: "easier-week-after-the-fitness-test",
    checkId: "easier-weeks-lighter",
    reason:
      "The 60-minute fitness test takes the place of a longer ride, so that week can be shorter than the easier week after it.",
    atMostPlans: 1,
    explains: ({ place }, failed) =>
      weekAt(failed, place.week - 1)?.sessions.some(({ role }) => role === "fitness-test") === true,
    example: input({
      goal: { kind: "focus", focus: "climbing", weeks: 18 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 26,
        longestWorkoutHours: 6.5,
        usableWeekdays: [2],
        baseline: "starting-again",
      },
      limits: { rules: [{ kind: "no-hard-training", end: "2000-03-10" }] },
      overrides: { start: "1999-11-18", ftp: { kind: "test-first" } },
      today: "1999-11-06",
    }),
  },
  {
    id: "easier-week-after-a-week-with-no-rides",
    checkId: "easier-weeks-lighter",
    reason:
      "The athlete's limits leave the week before without any ride. The planner still calls the next week easier, although it cannot be lighter than an empty week.",
    atMostPlans: 60,
    explains: ({ place }, failed) => weekAt(failed, place.week - 1)?.sessions.length === 0,
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2, 4, 6],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "time-off", start: "1999-01-18", end: "1999-01-24" }] },
    }),
  },
  {
    id: "easier-week-next-to-a-limited-week",
    checkId: "easier-weeks-lighter",
    reason:
      "The planner sizes each week from its share of the weekly hours and never compares two weeks. Days off, minute limits and group rides shorten the week before, and the easier week stays as long.",
    atMostPlans: 134,
    explains: ({ place }, failed) =>
      [place.week - 1, place.week].some((number) =>
        hasALimitedDay(weekAt(failed, number), failed.athlete),
      ),
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2, 4, 6],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "time-off", start: "1999-01-18", end: "1999-01-21" }] },
    }),
  },
  {
    id: "group-rides-on-neighbouring-days",
    checkId: "hard-day-spacing",
    reason:
      "The athlete confirmed hard group rides on two days in a row. The planner keeps both and says nothing.",
    atMostPlans: 3,
    explains: (violation, failed) => {
      const earlier = hardSessionBefore(violation, failed);
      const later = sessionNamed(violation.place, failed);
      return [earlier, later].every((session) => session !== undefined && isHardGroupRide(session));
    },
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        usableWeekdays: [2, 4, 7],
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "fixed-ride", day: 3, minutes: 60, effort: "hard" },
          { kind: "fixed-ride", day: 4, minutes: 60, effort: "hard" },
        ],
      },
    }),
  },
  {
    id: "hard-ride-the-day-before-next-week's-group-ride",
    checkId: "hard-day-spacing",
    reason:
      "The planner looks back at the hard days of the week before, never ahead. When time off removes one group ride, the hard ride that replaces it can land on the last day of the week, next to the group ride that opens the next week.",
    atMostPlans: 0,
    explains: (violation, failed) => {
      const earlier = hardSessionBefore(violation, failed);
      const later = sessionNamed(violation.place, failed);
      if (earlier === undefined || later === undefined) return false;
      const weekBefore = weekAt(failed, violation.place.week - 1);
      return (
        isHardGroupRide(later) &&
        !isHardGroupRide(earlier) &&
        weekBefore?.sessions.includes(earlier) === true
      );
    },
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        usableWeekdays: [1, 5],
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "fixed-ride", day: 2, minutes: 90, effort: "hard" },
          { kind: "time-off", start: "1999-01-12", end: "1999-01-12" },
        ],
      },
      overrides: { start: "1999-01-05" },
    }),
  },
  {
    id: "calendar-week-full-before-next-week's-fixed-rides",
    checkId: "rides-per-calendar-week",
    reason:
      "When plan weeks do not start on a Monday, the planner fills the end of one week without looking at the group ride and event that open the next, so Monday to Sunday can hold six rides.",
    atMostPlans: 0,
    explains: (violation, failed) =>
      violation.measured - fixedRidesOpeningTheNextWeek(violation, failed) <=
      (violation.expected.atMost ?? 0),
    example: input({
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-06-20" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 13,
        longestWorkoutHours: 1.5,
        usableWeekdays: [1, 2, 3, 4, 5, 6, 7],
        baseline: "starting-again",
      },
      limits: {
        rules: [
          { kind: "time-off", start: "1999-03-25", end: "1999-03-27" },
          { kind: "fixed-ride", day: 6, minutes: 223, effort: "easy" },
        ],
      },
      today: "1999-02-24",
      firstDay: 6,
    }),
  },
  {
    id: "more-hard-group-rides-than-the-athlete-allows",
    checkId: "hard-sessions-per-week",
    reason:
      "The athlete confirmed more hard group rides than their own limit on hard sessions. The planner keeps them all and says nothing.",
    atMostPlans: 7,
    explains: ({ place }, failed) =>
      (weekAt(failed, place.week)?.sessions.filter(isHardGroupRide).length ?? 0) >
      (failed.athlete.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY),
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        usableWeekdays: [2, 4, 7],
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "fixed-ride", day: 3, minutes: 60, effort: "hard" },
          { kind: "fixed-ride", day: 6, minutes: 60, effort: "hard" },
        ],
      },
      overrides: { maxHardSessionsPerWeek: 1 },
    }),
  },
  {
    id: "fitness-test-not-counted-next-to-a-group-ride",
    checkId: "hard-sessions-per-week",
    reason:
      "The planner adds the fitness test to a week that already holds a hard group ride and does not count the test as a hard session.",
    atMostPlans: 1,
    explains: ({ place }, failed) => {
      const hard = weekAt(failed, place.week)?.sessions.filter(isHard) ?? [];
      return (
        hard.some(({ role }) => role === "fitness-test") &&
        hard.some(isHardGroupRide) &&
        hard.length - 1 <= (failed.athlete.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY)
      );
    },
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        usableWeekdays: [1, 4],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "fixed-ride", day: 3, minutes: 90, effort: "hard" }] },
      overrides: { ftp: { kind: "test-first" }, maxHardSessionsPerWeek: 1 },
    }),
  },
];
