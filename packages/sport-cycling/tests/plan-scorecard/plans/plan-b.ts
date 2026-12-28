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

const AROUND = { warmUp: 10, coolDown: 10 };

function sweetSpot(count: number, minutes: number) {
  return keyRide(
    TUESDAY,
    `Sweet spot ${count} x ${minutes} min`,
    sets(count, [effort(minutes, between(88, 94))], 4),
    AROUND,
  );
}

function tempo(count: number, minutes: number) {
  return keyRide(
    THURSDAY,
    `Tempo ${count} x ${minutes} min`,
    sets(count, [effort(minutes, at(80))], 4),
    AROUND,
  );
}

function vo2max(count: number, minutes: number) {
  return keyRide(
    THURSDAY,
    `VO2max ${count} x ${minutes} min`,
    sets(count, [effort(minutes, at(112))], minutes),
    AROUND,
  );
}

export const PLAN_B_HOURS = [4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 2.8, 4.5];

export const PLAN_B: WrittenPlan = {
  plan: writtenPlan("Plan B", [
    {
      rides: [
        sweetSpot(2, 12),
        tempo(2, 10),
        easyRide(SATURDAY, 60),
        easyRide(SUNDAY, 110, "Long ride"),
      ],
    },
    {
      rides: [
        sweetSpot(2, 15),
        tempo(2, 12),
        easyRide(SATURDAY, 50),
        easyRide(SUNDAY, 110, "Long ride"),
      ],
    },
    {
      rides: [
        sweetSpot(3, 12),
        tempo(2, 14),
        easyRide(SATURDAY, 40),
        easyRide(SUNDAY, 106, "Long ride"),
      ],
    },
    {
      rides: [
        sweetSpot(3, 14),
        vo2max(4, 3),
        easyRide(SATURDAY, 45),
        easyRide(SUNDAY, 107, "Long ride"),
      ],
    },
    {
      rides: [
        sweetSpot(3, 16),
        vo2max(5, 3),
        easyRide(SATURDAY, 40),
        easyRide(SUNDAY, 100, "Long ride"),
      ],
    },
    {
      rides: [
        sweetSpot(2, 25),
        vo2max(6, 3),
        easyRide(SATURDAY, 40),
        easyRide(SUNDAY, 96, "Long ride"),
      ],
    },
    {
      easier: true,
      rides: [easyRide(TUESDAY, 48), easyRide(THURSDAY, 45), easyRide(SUNDAY, 75, "Long ride")],
    },
    {
      rides: [
        sweetSpot(3, 18),
        vo2max(5, 4),
        easyRide(SATURDAY, 40),
        easyRide(SUNDAY, 84, "Long ride"),
      ],
    },
  ]),
  athlete: {
    weeklyMinutesLimit: 270,
    longestRideMinutes: 270,
    rideDays: { kind: "chosen", weekdays: [TUESDAY, THURSDAY, SATURDAY, SUNDAY] },
    rules: [],
    maxHardSessionsPerWeek: null,
    goal: { kind: "focus", focus: "general", weeks: 8 },
    recentRiding: "regular",
    ftpWatts: null,
    recentWeeklyMinutes: 270,
  },
};
