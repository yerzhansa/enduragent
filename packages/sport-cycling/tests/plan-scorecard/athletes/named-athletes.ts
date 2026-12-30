import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";

export interface NamedAthlete {
  readonly name: string;
  readonly input: CreationBuildInput;
  readonly known: Partial<AthleteCard>;
}

const TODAY = "1999-01-02";

function inputOf(
  fields: Pick<CreationBuildInput, "goal" | "week" | "ftp"> & Partial<CreationBuildInput>,
): CreationBuildInput {
  return {
    limits: { rules: [] },
    overrides: {},
    today: TODAY,
    firstDay: 1,
    fingerprintSource: null,
    ...fields,
  };
}

export const NAMED_ATHLETES: readonly NamedAthlete[] = [
  {
    name: "beginner with 3 hours a week",
    input: inputOf({
      goal: { kind: "focus", focus: "general", weeks: 8 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 3,
        longestWorkoutHours: 1.5,
        usableWeekdays: [2, 4, 7],
        baseline: "occasional",
      },
      ftp: null,
      overrides: { ftp: { kind: "by-feel" }, maxHardSessionsPerWeek: 1 },
    }),
    known: { recentWeeklyMinutes: 90, longestRecentRideMinutes: 45 },
  },
  {
    name: "intermediate with 6 hours a week",
    input: inputOf({
      goal: { kind: "focus", focus: "raise-ftp", weeks: 12 },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2.5,
        usableWeekdays: [2, 4, 6, 7],
        baseline: "regular",
      },
      ftp: 230,
      overrides: { maxHardSessionsPerWeek: 2 },
    }),
    known: { recentWeeklyMinutes: 300, longestRecentRideMinutes: 120 },
  },
  {
    name: "racer with 12 hours a week",
    input: inputOf({
      goal: { kind: "event", name: "Synthetic Road Race", date: "1999-05-30" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 12,
        longestWorkoutHours: 4.5,
        usableWeekdays: [1, 2, 3, 4, 6, 7],
        baseline: "regular",
      },
      ftp: 320,
      overrides: { maxHardSessionsPerWeek: 3 },
    }),
    known: {
      eventType: "road-race",
      recentWeeklyMinutes: 660,
      longestRecentRideMinutes: 240,
    },
  },
  {
    name: "rider returning after 4 weeks off",
    input: inputOf({
      goal: { kind: "focus", focus: "endurance", weeks: 10 },
      week: {
        mode: "flexible",
        weeklyHoursLimit: 5,
        longestWorkoutHours: 2,
        baseline: "starting-again",
      },
      ftp: 210,
      overrides: { ftp: { kind: "test-first" } },
    }),
    known: { weeksOff: 4, recentWeeklyMinutes: 0, longestRecentRideMinutes: 0 },
  },
  {
    name: "event rider with limits and a group ride",
    input: inputOf({
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-04-18" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 4,
        usableWeekdays: [2, 4, 7],
        baseline: "regular",
      },
      limits: {
        rules: [
          { kind: "fixed-ride", day: 6, minutes: 90, effort: "easy" },
          { kind: "weekday-duration", day: 4, minutes: 75 },
          { kind: "hard-weekday", day: 7 },
          { kind: "time-off", start: "1999-03-01", end: "1999-03-05" },
        ],
      },
      ftp: 260,
      overrides: { maxHardSessionsPerWeek: 2 },
    }),
    known: {
      eventType: "gran-fondo",
      recentWeeklyMinutes: 360,
      longestRecentRideMinutes: 180,
    },
  },
  {
    name: "climber who rides three days in a row and tests first",
    input: inputOf({
      goal: { kind: "event", name: "Synthetic Hill Climb", date: "1998-08-02" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [1, 2, 3],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "max-duration", minutes: 45, end: "1998-07-13" }] },
      ftp: 248,
      overrides: { start: "1998-07-07", ftp: { kind: "test-first" } },
      today: "1998-07-07",
    }),
    known: {},
  },
];
