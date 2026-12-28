import type { Input } from "./input-edits.js";

export interface FindingExample {
  readonly input: string;
  readonly edit: string;
  readonly athlete: Input;
}

const athleteOn = (
  today: string,
  goal: Input["goal"],
  week: Input["week"],
  fields: Partial<Input> = {},
): Input => ({
  goal,
  week,
  limits: { rules: [] },
  overrides: {},
  today,
  firstDay: 1,
  ftp: null,
  fingerprintSource: null,
  ...fields,
});

export const FINDING_EXAMPLES: Readonly<Record<string, FindingExample>> = {
  "plan-starts-in-another-week": {
    input: "week[fixed].usableWeekdays",
    edit: "one more day",
    athlete: athleteOn(
      "2003-07-03",
      { kind: "focus", focus: "climbing", weeks: 4 },
      {
        mode: "fixed",
        weeklyHoursLimit: 3,
        longestWorkoutHours: 1,
        usableWeekdays: [7, 4],
        baseline: "occasional",
      },
      { limits: { rules: [{ kind: "no-training", start: "2003-07-10", end: "2003-07-20" }] } },
    ),
  },
  "ride-becomes-a-long-ride": {
    input: "week.weeklyHoursLimit",
    edit: "twice the hours",
    athlete: athleteOn(
      "2001-04-10",
      { kind: "event", name: "Synthetic Gran Fondo", date: "2001-09-08" },
      {
        mode: "fixed",
        weeklyHoursLimit: 1,
        longestWorkoutHours: 1,
        usableWeekdays: [5],
        baseline: "regular",
      },
    ),
  },
  "left-over-time-under-half-an-hour": {
    input: "week.longestWorkoutHours",
    edit: "half an hour more",
    athlete: athleteOn(
      "1997-01-08",
      { kind: "focus", focus: "endurance", weeks: 4 },
      { mode: "flexible", weeklyHoursLimit: 4.5, longestWorkoutHours: 2, baseline: "regular" },
      { limits: { rules: [{ kind: "fixed-ride", day: 7, minutes: 145, effort: "easy" }] } },
    ),
  },
  "flexible-week-takes-the-lowest-day-limit": {
    input: "limits.rules[time-off].start",
    edit: "time off that starts a day later",
    athlete: athleteOn(
      "1996-01-08",
      { kind: "focus", focus: "raise-ftp", weeks: 4 },
      {
        mode: "flexible",
        weeklyHoursLimit: 12,
        longestWorkoutHours: 3.5,
        baseline: "starting-again",
      },
      { limits: { rules: [{ kind: "weekday-duration", day: 1, minutes: 23 }] }, firstDay: 6 },
    ),
  },
  "ride-goes-to-a-day-that-holds-less": {
    input: "week[fixed].usableWeekdays",
    edit: "one more day",
    athlete: athleteOn(
      "1996-01-02",
      { kind: "event", name: "Synthetic Gran Fondo", date: "1996-03-06" },
      {
        mode: "fixed",
        weeklyHoursLimit: 14,
        longestWorkoutHours: 2.5,
        usableWeekdays: [3, 6, 1, 2, 7],
        baseline: "regular",
      },
      { overrides: { start: "1996-01-06" } },
    ),
  },
  "hard-ride-takes-the-place-of-a-longer-ride": {
    input: "week[fixed].usableWeekdays",
    edit: "one more day",
    athlete: athleteOn(
      "1998-08-01",
      { kind: "focus", focus: "raise-ftp", weeks: 4 },
      {
        mode: "fixed",
        weeklyHoursLimit: 13,
        longestWorkoutHours: 2.5,
        usableWeekdays: [3, 7, 1, 6, 2],
        baseline: "occasional",
      },
    ),
  },
  "calendar-week-is-full": {
    input: "week[fixed].usableWeekdays",
    edit: "one more day",
    athlete: athleteOn(
      "1999-10-29",
      { kind: "event", name: "Synthetic Gran Fondo", date: "1999-12-05" },
      {
        mode: "fixed",
        weeklyHoursLimit: 4.5,
        longestWorkoutHours: 3.5,
        usableWeekdays: [4, 5, 1, 6],
        baseline: "regular",
      },
      { firstDay: 6 },
    ),
  },
  "short-group-ride-takes-the-place-of-a-ride": {
    input: "limits.rules[time-off].start",
    edit: "time off that starts a day later",
    athlete: athleteOn(
      "2000-08-06",
      { kind: "event", name: "Synthetic Gran Fondo", date: "2000-11-10" },
      { mode: "flexible", weeklyHoursLimit: 14, longestWorkoutHours: 2, baseline: "occasional" },
      { limits: { rules: [{ kind: "fixed-ride", day: 7, minutes: 8, effort: "easy" }] } },
    ),
  },
  "rides-rounded-down": {
    input: "limits.rules[weekday-duration].minutes",
    edit: "five minutes more",
    athlete: athleteOn(
      "2004-10-11",
      { kind: "focus", focus: "climbing", weeks: 4 },
      { mode: "flexible", weeklyHoursLimit: 3.5, longestWorkoutHours: 1.5, baseline: "occasional" },
      { limits: { rules: [{ kind: "fixed-ride", day: 4, minutes: 1060, effort: "easy" }] } },
    ),
  },
  "hard-ride-next-to-the-week-before": {
    input: "week[fixed].usableWeekdays",
    edit: "one more day",
    athlete: athleteOn(
      "1996-01-02",
      { kind: "event", name: "Synthetic Gran Fondo", date: "1996-02-25" },
      {
        mode: "fixed",
        weeklyHoursLimit: 3.5,
        longestWorkoutHours: 3,
        usableWeekdays: [7, 5, 2, 4, 1, 6],
        baseline: "starting-again",
      },
      { overrides: { start: "1996-01-11" }, firstDay: 6 },
    ),
  },
  "no-ride-left-that-may-be-hard": {
    input: "week[fixed].usableWeekdays",
    edit: "one more day",
    athlete: athleteOn(
      "2000-06-12",
      { kind: "event", name: "Synthetic Gran Fondo", date: "2000-08-05" },
      {
        mode: "fixed",
        weeklyHoursLimit: 13,
        longestWorkoutHours: 7,
        usableWeekdays: [7, 6, 2, 4, 3, 1],
        baseline: "starting-again",
      },
      { firstDay: 6 },
    ),
  },
  "hard-ride-on-a-day-too-short-for-it": {
    input: "week[fixed].usableWeekdays",
    edit: "one more day",
    athlete: athleteOn(
      "1999-10-06",
      { kind: "focus", focus: "endurance", weeks: 9 },
      {
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 4.5,
        usableWeekdays: [3, 5],
        baseline: "starting-again",
      },
      {
        limits: { rules: [{ kind: "weekday-duration", day: 1, minutes: 23 }] },
        overrides: { ftp: { kind: "test-first" }, maxHardSessionsPerWeek: 1 },
        firstDay: 6,
      },
    ),
  },
  "group-rides-share-the-hours-in-order": {
    input: "limits.rules",
    edit: "the same limits in another order",
    athlete: athleteOn(
      "1999-09-14",
      { kind: "focus", focus: "climbing", weeks: 4 },
      {
        mode: "fixed",
        weeklyHoursLimit: 5,
        longestWorkoutHours: 4.5,
        usableWeekdays: [7, 2, 6, 4, 3, 5, 1],
        baseline: "occasional",
      },
      {
        limits: {
          rules: [
            { kind: "fixed-ride", day: 1, minutes: 135, effort: "hard" },
            { kind: "fixed-ride", day: 6, minutes: 206, effort: "easy" },
          ],
        },
      },
    ),
  },
  "fitness-test-no-longer-fits": {
    input: "week.longestWorkoutHours",
    edit: "half an hour more",
    athlete: athleteOn(
      "1998-07-20",
      { kind: "focus", focus: "climbing", weeks: 4 },
      {
        mode: "fixed",
        weeklyHoursLimit: 4,
        longestWorkoutHours: 3,
        usableWeekdays: [3, 4, 7],
        baseline: "starting-again",
      },
      {
        limits: { rules: [{ kind: "fixed-ride", day: 5, minutes: 187, effort: "hard" }] },
        overrides: { ftp: { kind: "test-first" } },
      },
    ),
  },
  "flexible-week-becomes-a-race-week": {
    input: "limits.rules",
    edit: "one limit on time less",
    athlete: athleteOn(
      "1999-01-14",
      { kind: "event", name: "Synthetic Gran Fondo", date: "1999-04-28" },
      { mode: "flexible", weeklyHoursLimit: 13.5, longestWorkoutHours: 7.5, baseline: "regular" },
      { limits: { rules: [{ kind: "time-off", start: "1999-04-24", end: "1999-05-06" }] } },
    ),
  },
};
