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
} from "./written-plan.js";

const FIRST_BLOCK = 106;
const SECOND_BLOCK = 109;
const THIRD_BLOCK = 112;

function fiveMinuteIntervals(count: number, percent: number) {
  return keyRide(TUESDAY, `VO2max ${count} x 5 min`, sets(count, [effort(5, at(percent))], 3), {
    warmUp: 15,
    coolDown: 10,
  });
}

function loadingWeek(
  count: number,
  percent: number,
  [wednesday, thursday, saturday, sunday]: readonly [number, number, number, number],
) {
  return {
    rides: [
      fiveMinuteIntervals(count, percent),
      easyRide(WEDNESDAY, wednesday),
      easyRide(THURSDAY, thursday),
      easyRide(SATURDAY, saturday),
      easyRide(SUNDAY, sunday, "Long ride"),
    ],
  };
}

function recoveryWeek([tuesday, thursday, saturday, sunday]: readonly [
  number,
  number,
  number,
  number,
]) {
  return {
    easier: true,
    rides: [
      easyRide(TUESDAY, tuesday),
      easyRide(THURSDAY, thursday),
      easyRide(SATURDAY, saturday),
      easyRide(SUNDAY, sunday, "Long ride"),
    ],
  };
}

export const PLAN_A_HOURS = [7.5, 8, 8.5, 4.8, 8, 8.5, 9, 5, 8.5, 9, 5.4, 4];

export const PLAN_A: WrittenPlan = {
  plan: writtenPlan("Plan A", [
    loadingWeek(4, FIRST_BLOCK, [75, 78, 80, 160]),
    loadingWeek(5, FIRST_BLOCK, [80, 80, 85, 170]),
    loadingWeek(6, FIRST_BLOCK, [82, 85, 90, 180]),
    recoveryWeek([60, 63, 60, 105]),
    loadingWeek(4, SECOND_BLOCK, [80, 83, 85, 175]),
    loadingWeek(5, SECOND_BLOCK, [85, 85, 90, 185]),
    loadingWeek(6, SECOND_BLOCK, [87, 90, 95, 195]),
    recoveryWeek([60, 65, 65, 110]),
    loadingWeek(4, THIRD_BLOCK, [85, 88, 90, 190]),
    loadingWeek(5, THIRD_BLOCK, [90, 90, 95, 200]),
    { ...loadingWeek(3, THIRD_BLOCK, [55, 60, 50, 110]), phase: "taper" },
    {
      phase: "taper",
      rides: [
        fiveMinuteIntervals(2, THIRD_BLOCK),
        easyRide(WEDNESDAY, 75),
        easyRide(THURSDAY, 74),
        easyRide(SATURDAY, 50),
        eventRide(SUNDAY, "Century", 330),
      ],
    },
  ]),
  athlete: {
    weeklyMinutesLimit: 480,
    longestRideMinutes: 480,
    rideDays: { kind: "chosen", weekdays: [TUESDAY, WEDNESDAY, THURSDAY, SATURDAY, SUNDAY] },
    rules: [],
    maxHardSessionsPerWeek: null,
    goal: { kind: "event", date: "1999-03-28" },
    recentRiding: "regular",
    ftpWatts: null,
    eventType: "century",
    recentWeeklyMinutes: 450,
  },
};
