import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { dateAfter, DAYS_IN_A_WEEK, weekdayOf } from "../../../src/plan-scorecard/civil-date.js";
import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanWeek } from "../../../src/plan-scorecard/plan.js";
import { hardDaySpacing } from "../../../src/plan-scorecard/promises/hard-day-spacing.js";
import type { Violation } from "../../../src/plan-scorecard/result.js";
import { isAthletesOwn } from "../../../src/plan-scorecard/sessions.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  causeOfAnEasierWeek,
  type EasierWeekCause,
  type FailedPlan,
} from "./easier-week-causes.js";

export interface PromiseFinding {
  readonly id: string;
  readonly checkId: string;
  readonly reason: string;
  readonly plansInShareRun: number;
  readonly explains: (violation: Violation, failed: FailedPlan) => boolean;
  readonly example: CreationBuildInput;
}

function weekAt({ plan }: FailedPlan, number: number | null): PlanWeek | undefined {
  return plan.weeks.find((week) => week.number === number);
}

const isHard = (session: PlanSession) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";

const isHardGroupRide = (session: PlanSession, { athlete }: FailedPlan) =>
  session.role === "group-ride" && isHard(session) && isAthletesOwn(session, athlete);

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
    (session) =>
      isAthletesOwn(session, failed.athlete) && session.date !== null && session.date <= sunday,
  ).length;
}

function hardSessionsIn(week: PlanWeek | undefined, failed: FailedPlan) {
  const hard = week?.sessions.filter(isHard) ?? [];
  return {
    groupRides: hard.filter((session) => isHardGroupRide(session, failed)).length,
    tests: hard.filter(({ role }) => role === "fitness-test").length,
  };
}

const mostHardSessions = ({ athlete }: FailedPlan) =>
  athlete.maxHardSessionsPerWeek ?? Number.POSITIVE_INFINITY;

const causedBy =
  (cause: EasierWeekCause) =>
  ({ place }: Violation, failed: FailedPlan) =>
    place.week !== null && causeOfAnEasierWeek(place.week, failed) === cause;

function hasRoomWithout(
  isLeftOut: (session: PlanSession, week: PlanWeek) => boolean,
  { place }: Violation,
  { plan, athlete }: FailedPlan,
): boolean {
  const weeks = plan.weeks.map((week) => ({
    ...week,
    sessions: week.sessions.filter((session) => !isHard(session) || !isLeftOut(session, week)),
  }));
  const outcome = hardDaySpacing.run({ ...plan, weeks }, athlete, PROVISIONAL_THRESHOLDS);
  return (
    outcome.result !== "fail" ||
    outcome.violations.every((violation) => violation.place.week !== place.week)
  );
}

const hasRoomWithoutHardGroupRides = (violation: Violation, failed: FailedPlan) =>
  hasRoomWithout((session) => isHardGroupRide(session, failed), violation, failed);

const hasRoomWithoutDatedHardRides = (violation: Violation, failed: FailedPlan) =>
  hasRoomWithout(({ date }) => date !== null, violation, failed);

const hasRoomWithoutTheWeekBefore = (violation: Violation, failed: FailedPlan) =>
  hasRoomWithout(
    ({ date }, { number }) => date === null && number + 1 === violation.place.week,
    violation,
    failed,
  );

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

export const WHAT_STILL_HIDES = [
  "A random run cannot tell a new fault from a known finding when a known cause also fits the week, or a wrong refusal of a plan from a right one. It then only counts the plans with each finding and the lost plans. On average it stays green until a count is this much higher than today:",
  "  2,000 athletes: 3.0 in 100 for one finding, 5.2 over the two largest, 10.5 at most, over all 14; 0.7 for lost plans",
  "  8,000 athletes: 1.5 in 100 for one finding, 2.6 over the two largest, 4.9 at most, over all 14; 0.3 for lost plans",
  "These are net increases, new minus gone, worked out from the limits. They do not say how many plans newly fail. One finding means the largest one; the others have less room. For two or all 14, the increases are added up. More athletes show smaller faults.",
  "A fault that also removes known failures can break more plans than this and stay hidden, and no number here limits it. Two planted examples: easier weeks one week late gave 2.7 in 100 plans a finding they did not have. With a second fault added, up to 3.4 in 100 plans failed that had kept every promise before. Every run of 8,000 athletes with these faults stayed green.",
  "Chance moves this. About 1 run in 100 stays green although the largest finding is up by 4.7 in 100 plans at 2,000 athletes or 2.3 at 8,000, or lost plans by 1.3 or 0.5.",
  "About 12 in 100 plans have a finding today. When the same finding gets worse in such a plan, a random run of any size does not count it. A promise that becomes undecided never turns a random run red; the merge tests limit that for seven checks.",
  "The merge list has no limit, but the fault must show in one of its own athletes. It misses a fault that shows in 1 of 1,000 athletes about 1 time in 7, and in 1 of 430 about 1 time in 100.",
].join("\n");

export const PROMISE_FINDINGS: readonly PromiseFinding[] = [
  {
    id: "easier-week-loses-the-hard-ride-cap",
    checkId: "easier-weeks-lighter",
    reason:
      "The planner caps a hard ride at 90 minutes and leaves the rest of the week's hours unused. The easier week has no hard ride, so its rides fill all of its hours and it can end up longer.",
    plansInShareRun: 3_324,
    explains: causedBy("hard-ride-cap"),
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
      "When the planner has one ride a week to plan, it gives a long ride half of the hours that are left. In the easier week half is under 60 minutes, so it plans an endurance ride instead, which has no such limit.",
    plansInShareRun: 315,
    explains: causedBy("long-ride-cap"),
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
    plansInShareRun: 17,
    explains: causedBy("fitness-test-before"),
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
    id: "easier-week-holds-the-fitness-test",
    checkId: "easier-weeks-lighter",
    reason:
      "The fitness test always lasts 60 minutes. For a rider with about one hour a week it can land in the easier week, which then is as long as a normal week.",
    plansInShareRun: 13,
    explains: causedBy("fitness-test-inside"),
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "flexible",
        weeklyHoursLimit: 1,
        longestWorkoutHours: 1,
        baseline: "regular",
      },
      limits: { rules: [{ kind: "no-hard-training", end: "1999-01-24" }] },
      overrides: { start: "1999-01-04", ftp: { kind: "test-first" } },
    }),
  },
  {
    id: "easier-week-after-a-week-with-no-rides",
    checkId: "easier-weeks-lighter",
    reason:
      "The athlete's limits leave the week before without any ride. The planner still calls the next week easier, although it cannot be lighter than an empty week.",
    plansInShareRun: 6_892,
    explains: causedBy("empty-week-before"),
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
    plansInShareRun: 14_350,
    explains: causedBy("athlete-limits"),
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
      "The athlete's own answers conflict: they confirmed hard group rides on two days in a row. The planner keeps both and says nothing.",
    plansInShareRun: 336,
    explains: (violation, failed) => {
      const earlier = hardSessionBefore(violation, failed);
      const later = sessionNamed(violation.place, failed);
      return [earlier, later].every(
        (session) => session !== undefined && isHardGroupRide(session, failed),
      );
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
      "The planner looks back at the hard days of the week before, never ahead. When a hard ride or the fitness test lands on the last day of a week, it can be next to the group ride that opens the next week.",
    plansInShareRun: 67,
    explains: (violation, failed) => {
      const earlier = hardSessionBefore(violation, failed);
      const later = sessionNamed(violation.place, failed);
      if (earlier === undefined || later === undefined) return false;
      const weekBefore = weekAt(failed, (violation.place.week ?? 0) - 1);
      return (
        isHardGroupRide(later, failed) &&
        !isHardGroupRide(earlier, failed) &&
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
    id: "flexible-hard-ride-with-no-day-away-from-a-group-ride",
    checkId: "hard-day-spacing",
    reason:
      "In a flexible week the planner counts hard rides but never looks at which days are open. When the athlete's hard group ride and blocked days leave only the days next to that ride, the week's own hard ride has no day.",
    plansInShareRun: 8,
    explains: (violation, failed) =>
      violation.place.session === undefined && hasRoomWithoutHardGroupRides(violation, failed),
    example: input({
      goal: { kind: "focus", focus: "raise-ftp", weeks: 12 },
      week: {
        mode: "flexible",
        weeklyHoursLimit: 3,
        longestWorkoutHours: 2,
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "fixed-ride", day: 3, minutes: 75, effort: "hard" },
          { kind: "weekday-unavailable", day: 5 },
          { kind: "weekday-unavailable", day: 6 },
          { kind: "weekday-unavailable", day: 7 },
          { kind: "weekday-unavailable", day: 1 },
        ],
      },
    }),
  },
  {
    id: "flexible-hard-ride-with-no-day-away-from-the-fitness-test",
    checkId: "hard-day-spacing",
    reason:
      "In a flexible week the planner counts hard rides but never looks at which days are open. When blocked days leave only the days next to the fitness test, the week's own hard ride has no day.",
    plansInShareRun: 0,
    explains: (violation, failed) =>
      violation.place.session === undefined &&
      !hasRoomWithoutHardGroupRides(violation, failed) &&
      hasRoomWithoutDatedHardRides(violation, failed),
    example: input({
      goal: { kind: "focus", focus: "raise-ftp", weeks: 8 },
      week: {
        mode: "flexible",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "weekday-unavailable", day: 4 },
          { kind: "weekday-unavailable", day: 5 },
          { kind: "weekday-unavailable", day: 6 },
          { kind: "weekday-unavailable", day: 7 },
          { kind: "no-hard-training", end: "1999-01-31" },
          { kind: "date-duration", date: "1999-02-01", minutes: 45 },
        ],
      },
      overrides: { ftp: { kind: "test-first" } },
    }),
  },
  {
    id: "flexible-hard-rides-forced-together-over-the-week-edge",
    checkId: "hard-day-spacing",
    reason:
      "In a flexible week the planner counts hard rides but never looks at which days are open. When blocked days leave only the last day of one week and the first day of the next, the hard rides of the two weeks must be on days in a row.",
    plansInShareRun: 0,
    explains: (violation, failed) =>
      violation.place.session === undefined &&
      !hasRoomWithoutDatedHardRides(violation, failed) &&
      hasRoomWithoutTheWeekBefore(violation, failed),
    example: input({
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-02-03" },
      week: {
        mode: "flexible",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "weekday-unavailable", day: 2 },
          { kind: "time-off", start: "1999-01-18", end: "1999-01-30" },
        ],
      },
      overrides: { start: "1999-01-04" },
    }),
  },
  {
    id: "calendar-week-full-before-next-week's-fixed-rides",
    checkId: "rides-per-calendar-week",
    reason:
      "When plan weeks do not start on a Monday, the planner fills the end of one week without looking at the group ride and event that open the next, so Monday to Sunday can hold six rides.",
    plansInShareRun: 6,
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
      "The athlete's own answers conflict: they confirmed more hard group rides than their own limit on hard sessions. The planner keeps them all, plus a fitness test when it is due, and says nothing.",
    plansInShareRun: 306,
    explains: ({ place, measured }, failed) => {
      const { groupRides, tests } = hardSessionsIn(weekAt(failed, place.week), failed);
      return groupRides > mostHardSessions(failed) && groupRides + tests === measured;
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
    plansInShareRun: 418,
    explains: ({ place, measured }, failed) => {
      const { groupRides, tests } = hardSessionsIn(weekAt(failed, place.week), failed);
      return tests === 1 && groupRides === mostHardSessions(failed) && groupRides + 1 === measured;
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

export const NO_PLAN_FINDINGS: readonly Pick<PromiseFinding, "id" | "reason" | "example">[] = [
  {
    id: "no-plan-although-a-group-ride-has-a-day",
    reason:
      "The planner looks for the first day to ride only among the chosen ride days. When all of them are blocked it says that nothing fits, although it puts group rides and the event on other days too. With the same days limited to 1 minute the athlete does get a plan, group rides included.",
    example: input({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2],
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "weekday-unavailable", day: 2 },
          { kind: "fixed-ride", day: 6, minutes: 90, effort: "easy" },
        ],
      },
    }),
  },
  {
    id: "no-plan-because-of-a-day-off-after-the-event",
    reason:
      "The same search does not stop at the event. A day off after the event moves the start past the event, and the planner asks for a later event date. Without that day off the athlete gets a plan with the event in it.",
    example: input({
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-01-09" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "time-off", start: "1999-01-12", end: "1999-01-12" }] },
      overrides: { start: "1999-01-06" },
    }),
  },
];
