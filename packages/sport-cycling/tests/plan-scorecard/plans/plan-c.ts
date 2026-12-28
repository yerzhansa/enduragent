import {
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

const SAME_WEEK = {
  rides: [
    keyRide(TUESDAY, "Sweet spot 3 x 12 min", sets(3, [effort(12, between(88, 94))], 3), {
      warmUp: 10,
      coolDown: 10,
    }),
    easyRide(THURSDAY, 65),
    easyRide(SATURDAY, 80),
    easyRide(SUNDAY, 150, "Long ride"),
  ],
};

export const PLAN_C: WrittenPlan = {
  plan: writtenPlan(
    "Plan C",
    Array.from({ length: 12 }, () => SAME_WEEK),
  ),
  athlete: {
    weeklyMinutesLimit: 360,
    longestRideMinutes: 150,
    rideDays: { kind: "chosen", weekdays: [TUESDAY, THURSDAY, SATURDAY, SUNDAY] },
    rules: [],
    maxHardSessionsPerWeek: null,
    goal: { kind: "focus", focus: "general", weeks: 12 },
    recentRiding: "regular",
    ftpWatts: null,
  },
};
