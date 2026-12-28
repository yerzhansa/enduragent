import type { PlanStep } from "../../../src/plan-scorecard/plan.js";
import {
  at,
  between,
  easyRide,
  effort,
  keyRide,
  SATURDAY,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
  type WrittenPlan,
} from "./written-plan.js";

const AROUND = { warmUp: 15, coolDown: 10 };

function sweetSpot(count: number, minutes: number) {
  return keyRide(
    TUESDAY,
    `Sweet spot ${count} x ${minutes} min`,
    sets(count, [effort(minutes, between(88, 94))], 4),
    { warmUp: 10, coolDown: 10 },
  );
}

function threshold(count: number, minutes: number, rest: number) {
  return keyRide(
    TUESDAY,
    `Threshold ${count} x ${minutes} min`,
    sets(count, [effort(minutes, between(95, 100))], rest),
    AROUND,
  );
}

function vo2max(count: number, minutes: number) {
  return keyRide(
    THURSDAY,
    `VO2max ${count} x ${minutes} min`,
    sets(count, [effort(minutes, between(110, 115))], minutes),
    AROUND,
  );
}

function longIntervals(minutes: number) {
  return keyRide(
    THURSDAY,
    `4 x ${minutes} min at about 104%`,
    sets(4, [effort(minutes, at(104))], 3),
    AROUND,
  );
}

function overUnders(minutes: number, over: number) {
  const pair: readonly PlanStep[] = [effort(2, at(95)), effort(over, at(105))];
  const pairs = Array.from({ length: minutes / (2 + over) }, () => pair).flat();
  return keyRide(THURSDAY, `Over-unders 3 x ${minutes} min`, sets(3, pairs, 4), AROUND);
}

const FTP_TEST = keyRide(
  THURSDAY,
  "FTP test",
  [effort(5, at(50)), effort(20, { kind: "all-out" })],
  { warmUp: 15, coolDown: 15 },
  "fitness-test",
);

const endurance = (minutes: number) => easyRide(SATURDAY, minutes, "Endurance ride");
const long = (minutes: number) => easyRide(SUNDAY, minutes, "Long ride");

export const TWELVE_WEEK_HOURS = [4.9, 5.3, 5.5, 3.6, 5.4, 5.7, 5.9, 3.8, 5.7, 5.9, 5.9, 3.4];
export const TWELVE_WEEK_HARD_MINUTES = [42, 51, 61, 20, 54, 64, 72, 20, 67, 81, 86, 20];

export const TWELVE_WEEK_EXAMPLE: WrittenPlan = {
  plan: writtenPlan("12-week example", [
    { rides: [sweetSpot(3, 10), vo2max(4, 3), endurance(63), long(120)] },
    { rides: [sweetSpot(3, 12), vo2max(5, 3), endurance(65), long(130)] },
    { rides: [sweetSpot(3, 15), vo2max(4, 4), endurance(61), long(135)] },
    {
      easier: true,
      rides: [sweetSpot(2, 10), easyRide(THURSDAY, 35), endurance(43), long(90)],
    },
    { rides: [threshold(3, 10, 4), longIntervals(6), endurance(61), long(135)] },
    { rides: [threshold(3, 12, 4), longIntervals(7), endurance(64), long(140)] },
    { rides: [threshold(4, 10, 4), longIntervals(8), endurance(59), long(145)] },
    {
      easier: true,
      rides: [threshold(2, 10, 4), easyRide(THURSDAY, 40), endurance(45), long(90)],
    },
    { rides: [threshold(2, 20, 5), overUnders(9, 1), endurance(63), long(140)] },
    { rides: [threshold(3, 15, 5), overUnders(12, 1), endurance(51), long(145)] },
    { rides: [threshold(2, 25, 5), overUnders(12, 2), endurance(46), long(150)] },
    {
      easier: true,
      rides: [easyRide(TUESDAY, 40), FTP_TEST, endurance(39), long(70)],
    },
  ]),
  athlete: {
    weeklyMinutesLimit: 360,
    longestRideMinutes: 150,
    rideDays: { kind: "chosen", weekdays: [TUESDAY, THURSDAY, SATURDAY, SUNDAY] },
    rules: [],
    maxHardSessionsPerWeek: null,
    goal: { kind: "focus", focus: "raise-ftp", weeks: 12 },
    recentRiding: "regular",
    ftpWatts: null,
    recentWeeklyMinutes: 300,
  },
};
