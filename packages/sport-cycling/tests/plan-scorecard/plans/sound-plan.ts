import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter } from "../../../src/plan-scorecard/civil-date.js";
import type {
  PlanSession,
  PlanWeek,
  ScorecardPlan,
  Weekday,
} from "../../../src/plan-scorecard/plan.js";
import {
  at,
  easyRide,
  effort,
  keyRide,
  SATURDAY,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
} from "./written-plan.js";

export const hardRide = (weekday: Weekday) =>
  keyRide(weekday, "Threshold intervals", sets(3, [effort(10, at(95))], 5), {
    warmUp: 15,
    coolDown: 10,
  });

const loadingWeek = {
  rides: [hardRide(TUESDAY), easyRide(THURSDAY, 60), easyRide(SATURDAY, 60), easyRide(SUNDAY, 120)],
};

const easierWeek = {
  rides: [easyRide(TUESDAY, 60), easyRide(THURSDAY, 45), easyRide(SUNDAY, 90)],
  easier: true,
};

export const SOUND_PLAN = writtenPlan("Sound plan", [
  loadingWeek,
  loadingWeek,
  loadingWeek,
  easierWeek,
]);

export const SOUND_ATHLETE: AthleteCard = {
  weeklyMinutesLimit: 360,
  longestRideMinutes: 180,
  rideDays: { kind: "chosen", weekdays: [2, 4, 6, 7] },
  rules: [],
  maxHardSessionsPerWeek: 1,
  goal: { kind: "focus", focus: "general", weeks: 4 },
  recentRiding: "regular",
  ftpWatts: 250,
};

export function weekChanged(
  plan: ScorecardPlan,
  number: number,
  change: (week: PlanWeek) => Partial<PlanWeek>,
): ScorecardPlan {
  return {
    ...plan,
    weeks: plan.weeks.map((week) => (week.number === number ? { ...week, ...change(week) } : week)),
  };
}

export function rideChanged(
  plan: ScorecardPlan,
  number: number,
  weekday: Weekday,
  change: Partial<PlanSession>,
): ScorecardPlan {
  return weekChanged(plan, number, ({ start, sessions }) => ({
    sessions: sessions.map((session) =>
      session.date === dateAfter(start, weekday - 1) ? { ...session, ...change } : session,
    ),
  }));
}

export function rideAdded(
  plan: ScorecardPlan,
  number: number,
  weekday: Weekday,
  ride: Partial<PlanSession> = {},
): ScorecardPlan {
  return weekChanged(plan, number, ({ start, sessions }) => ({
    sessions: [
      ...sessions,
      {
        id: `added-${number}-${weekday}`,
        name: "Added ride",
        role: "training",
        date: dateAfter(start, weekday - 1),
        minutes: 30,
        steps: [{ minutes: 30, target: at(60) }],
        statedEffort: null,
        claimedPurpose: null,
        ...ride,
      },
    ],
  }));
}

export const FITNESS_TEST: Partial<PlanSession> = {
  name: "Fitness test",
  role: "fitness-test",
  minutes: 60,
  steps: [
    { minutes: 25, target: { kind: "ramp", from: 45, to: 65 } },
    { minutes: 20, target: { kind: "all-out" } },
    { minutes: 15, target: at(45) },
  ],
};

export function testedIn(week: number, weekday: Weekday = TUESDAY): ScorecardPlan {
  return rideChanged(SOUND_PLAN, week, weekday, FITNESS_TEST);
}

export function withoutDates(plan: ScorecardPlan): ScorecardPlan {
  return {
    ...plan,
    weeks: plan.weeks.map((week) => ({
      ...week,
      sessions: week.sessions.map((session) => ({ ...session, date: null })),
    })),
  };
}

export function withoutRides(plan: ScorecardPlan): ScorecardPlan {
  return { ...plan, weeks: plan.weeks.map((week) => ({ ...week, sessions: [] })) };
}

export function startedLater(plan: ScorecardPlan, days: number): ScorecardPlan {
  return {
    ...plan,
    weeks: plan.weeks.map((week) => ({
      ...week,
      start: dateAfter(week.start, days),
      end: dateAfter(week.end, days),
      sessions: week.sessions.map((session) => ({
        ...session,
        date: session.date === null ? null : dateAfter(session.date, days),
      })),
    })),
  };
}
