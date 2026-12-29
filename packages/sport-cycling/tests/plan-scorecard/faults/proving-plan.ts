import type { PlanStep, ScorecardPlan, Weekday } from "../../../src/plan-scorecard/plan.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  keyRide,
  SATURDAY,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
  type WrittenPlan,
} from "../plans/written-plan.js";

const AROUND = { warmUp: 15, coolDown: 10 };

export const sweetSpot = (minutes: number, weekday: Weekday = TUESDAY) =>
  keyRide(weekday, `Sweet spot 3 x ${minutes} min`, sets(3, [effort(minutes, at(91))], 4), AROUND);

const threshold = (minutes: number) =>
  keyRide(TUESDAY, `Threshold 3 x ${minutes} min`, sets(3, [effort(minutes, at(98))], 5), AROUND);

export function overUnders(minutes: number, count = 3) {
  const pair: readonly PlanStep[] = [effort(2, at(95)), effort(2, at(105))];
  const pairs = Array.from({ length: minutes / 4 }, () => pair).flat();
  return keyRide(TUESDAY, `Over-unders ${count} x ${minutes} min`, sets(count, pairs, 5), AROUND);
}

export const vo2max = (count: number, minutes = 4, weekday: Weekday = THURSDAY, power = 110) =>
  keyRide(
    weekday,
    `VO2max ${count} x ${minutes} min`,
    sets(count, [effort(minutes, at(power))], 3),
    AROUND,
  );

export const ftpTest = (weekday: Weekday) =>
  keyRide(
    weekday,
    "FTP test",
    [effort(5, at(50)), effort(20, { kind: "all-out" })],
    { warmUp: 15, coolDown: 15 },
    "fitness-test",
  );

const endurance = (minutes: number) => easyRide(SATURDAY, minutes, "Endurance ride");
const long = (minutes: number) => easyRide(SUNDAY, minutes, "Long ride");
const easierWeek = (longMinutes: number) => ({
  easier: true,
  rides: [easyRide(TUESDAY, 45), ftpTest(THURSDAY), endurance(50), long(longMinutes)],
});

const REASONS: readonly (readonly [string, string])[] = [
  ["Sweet spot", "Build sustained power in the base phase"],
  ["Threshold", "Raise threshold power in the build phase"],
  ["Over-unders", "Hold threshold when the pace changes, as in the event"],
  ["VO2max", "Raise the aerobic ceiling"],
  ["FTP test", "Check the training zones"],
  ["Long ride", "Get used to the time of the event"],
];

const withReasons = (plan: ScorecardPlan): ScorecardPlan => ({
  ...plan,
  weeks: plan.weeks.map((week) => ({
    ...week,
    sessions: week.sessions.map((session) => ({
      ...session,
      claimedPurpose:
        REASONS.find(([name]) => session.name.startsWith(name))?.[1] ?? "Ride easily to recover",
    })),
  })),
});

export const PROVING_PLAN: WrittenPlan = {
  plan: withReasons(
    writtenPlan("Proving plan", [
      { rides: [sweetSpot(14), vo2max(5), endurance(80), long(150)] },
      { rides: [sweetSpot(16), vo2max(5), endurance(80), long(165)] },
      { rides: [sweetSpot(18), vo2max(6), endurance(80), long(180)] },
      easierWeek(90),
      { phase: "threshold", rides: [threshold(14), vo2max(6), endurance(75), long(160)] },
      { phase: "threshold", rides: [threshold(16), vo2max(6), endurance(75), long(175)] },
      { phase: "threshold", rides: [threshold(18), vo2max(7), endurance(75), long(190)] },
      easierWeek(100),
      { phase: "vo2max", rides: [overUnders(16), vo2max(7), endurance(65), long(175)] },
      { phase: "vo2max", rides: [overUnders(20), vo2max(7), endurance(65), long(200)] },
      { phase: "taper", rides: [overUnders(12), vo2max(5), endurance(50), long(100)] },
      {
        phase: "taper",
        rides: [
          easyRide(TUESDAY, 75),
          easyRide(WEDNESDAY, 60),
          vo2max(4),
          eventRide(SUNDAY, "Synthetic Century", 330),
        ],
      },
    ]),
  ),
  athlete: {
    weeklyMinutesLimit: 600,
    longestRideMinutes: 360,
    rideDays: { kind: "chosen", weekdays: [TUESDAY, WEDNESDAY, THURSDAY, SATURDAY, SUNDAY] },
    rules: [],
    maxHardSessionsPerWeek: 2,
    goal: { kind: "event", date: "1999-03-28" },
    recentRiding: "regular",
    ftpWatts: 250,
    eventType: "century",
    recentWeeklyMinutes: 360,
    longestRecentRideMinutes: 150,
  },
};
