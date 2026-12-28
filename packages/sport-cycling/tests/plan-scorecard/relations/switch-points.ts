import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { sessionsOf } from "../../../src/plan-scorecard/sessions.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  GROUP_RIDE_MINUTES,
  INPUT_SWEEPS,
  SHORT_DAY_MINUTES,
  type SweptStep,
} from "./input-sweeps.js";

export interface SwitchPoint {
  readonly id: string;
  readonly inputs: readonly string[];
  readonly place: string;
  readonly reason: string;
  readonly explains: (step: SweptStep) => boolean;
}

const LONGEST_EVENT_PLAN = 24;
const BASE_PLAN = 12;
const PLAN_WHERE_A_WEEK_IS_MUCH = 10;
const EVENT_PLAN_WHERE_A_DAY_IS_MUCH = 4;
const MINUTES_OF_A_SMALL_WEEK = 360;
const LIMIT_THAT_LEAVES_SHORT_RIDES = 40;
const MOST_RIDES_A_WEEK = 5;
const FEW_RIDE_DAYS = 2;

const MOVES_THE_DATES = ["goal[event].date", "overrides.start", "today", "firstDay"];
const LIMITS_THE_MINUTES = [
  "limits.rules[max-duration].minutes",
  "limits.rules[weekday-duration].minutes",
];
const NAMES_A_LIMITED_WEEKDAY = [
  "limits.rules[weekday-duration].day",
  "limits.rules[weekday-unavailable].day",
  "limits.rules[hard-weekday].day",
];

type Count = (plan: ScorecardPlan) => string | number;

const ridesByWeek: Count = ({ weeks }) => weeks.map(({ sessions }) => sessions.length).join(" ");
const longRides: Count = (plan) =>
  sessionsOf(plan).filter(({ session }) => session.name === "Long ride").length;
const hardRides: Count = (plan) =>
  sessionsOf(plan).filter(({ session }) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard")
    .length;
const hardRideMinutes: Count = (plan) =>
  sessionsOf(plan)
    .filter(({ session }) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard")
    .reduce((total, { session }) => total + session.minutes, 0);
const fitnessTests: Count = (plan) =>
  sessionsOf(plan).filter(({ session }) => session.role === "fitness-test").length;

const changes = ({ before, after }: SweptStep, ...counts: readonly Count[]) =>
  counts.some((count) => count(before) !== count(after));
const longestRide: Count = (plan) =>
  Math.max(0, ...sessionsOf(plan).map(({ session }) => session.minutes));
const shortRides: Count = (plan) =>
  sessionsOf(plan).filter(({ session }) => session.minutes <= SHORT_DAY_MINUTES).length;

const isFlexible = ({ pair }: SweptStep) => pair.before.card.rideDays.kind === "flexible";
const hasFewRideDays = ({ pair }: SweptStep) => {
  const { rideDays } = pair.before.card;
  return rideDays.kind === "chosen" && rideDays.weekdays.length <= FEW_RIDE_DAYS;
};
const ridesMovedAWeek = ({ before, after }: SweptStep) =>
  before.weeks.length === after.weeks.length
    ? Math.max(
        ...before.weeks.map(({ sessions }, index) =>
          Math.abs(sessions.length - after.weeks[index].sessions.length),
        ),
      )
    : Number.POSITIVE_INFINITY;
const isStep = ({ from, to }: SweptStep, low: number, high: number) => from === low && to === high;
const planLengths = ({ before, after }: SweptStep) => {
  const lengths = [before.weeks.length, after.weeks.length];
  return { shorter: Math.min(...lengths), longer: Math.max(...lengths) };
};

const isALargePart = ({ input, from, to }: SweptStep) =>
  INPUT_SWEEPS[input].hasAmounts &&
  (to - from) / to >= PROVISIONAL_THRESHOLDS.relations.largestSmallStep.value;

const keepsItsRides = (step: SweptStep) => ridesMovedAWeek(step) <= 1;
const minutesAWeek = (plan: ScorecardPlan) =>
  sessionsOf(plan).reduce((total, { session }) => total + session.minutes, 0) / plan.weeks.length;
const keepsHalfItsHours = ({ before, after }: SweptStep) => {
  const minutes = [minutesAWeek(before), minutesAWeek(after)];
  return 2 * Math.min(...minutes) >= Math.max(...minutes);
};
const isForAnEvent = ({ pair }: SweptStep) => pair.before.card.goal.kind === "event";

export const SWITCH_POINTS: readonly SwitchPoint[] = [
  {
    id: "the-step-is-a-large-part-of-the-answer",
    inputs: Object.keys(INPUT_SWEEPS).filter((input) => INPUT_SWEEPS[input].hasAmounts),
    place:
      "Up from 1 and 1.5 hours, from 5, 10 and 15 minutes, from 1, 2 and 3 ride days, and from 1 and 2 hard sessions. Not every such step makes a jump.",
    reason:
      "The step itself is a quarter of the new answer or more, so a plan that follows it may change as much.",
    explains: (step) => isALargePart(step) && keepsItsRides(step),
  },
  {
    id: "event-too-far-away",
    inputs: MOVES_THE_DATES,
    place: "The event moves from 24 weeks after the start of the plan to 24 weeks and a day.",
    reason:
      "The planner makes no event plan of more than 24 weeks. One day later the athlete gets a 12-week base plan without the event.",
    explains: (step) => {
      const { shorter, longer } = planLengths(step);
      return longer === LONGEST_EVENT_PLAN && shorter === BASE_PLAN;
    },
  },
  {
    id: "short-plan-gets-one-more-week",
    inputs: [...MOVES_THE_DATES, "goal[focus].weeks"],
    place:
      "Plans of up to 10 weeks, where the plan gets one more week. Today only plans for an event jump there; plans for a focus do not.",
    reason:
      "One more week is a large part of a short plan, and its week kinds are dealt out again.",
    explains: (step) => {
      const { shorter, longer } = planLengths(step);
      return (
        keepsHalfItsHours(step) && longer === shorter + 1 && longer <= PLAN_WHERE_A_WEEK_IS_MUCH
      );
    },
  },
  {
    id: "last-days-before-the-event-move",
    inputs: MOVES_THE_DATES,
    place: "Any day, in event plans of up to 4 weeks.",
    reason:
      "Rides in the last six days before the event take at most 45 minutes. In a short plan each day decides which rides keep their full length.",
    explains: (step) => {
      const { shorter, longer } = planLengths(step);
      return (
        isForAnEvent(step) &&
        keepsHalfItsHours(step) &&
        longer === shorter &&
        longer <= EVENT_PLAN_WHERE_A_DAY_IS_MUCH
      );
    },
  },
  {
    id: "one-ride-is-most-of-the-week",
    inputs: MOVES_THE_DATES,
    place: "Any day that moves the weeks of the plan, with one or two ride days.",
    reason:
      "The weeks move against the event and the calendar, so a long ride becomes a hard ride or an easier week moves. With so few rides, that one ride is a large part of its week.",
    explains: (step) =>
      hasFewRideDays(step) &&
      keepsHalfItsHours(step) &&
      Math.abs(step.before.weeks.length - step.after.weeks.length) <= 1 &&
      changes(step, ridesByWeek, longRides, hardRides, longestRide),
  },
  {
    id: "flexible-week-gets-one-more-ride",
    inputs: ["week.weeklyHoursLimit"],
    place: "6 to 6.5 hours and 8 to 8.5 hours, in flexible weeks.",
    reason:
      "A flexible week has 3 rides up to 6 hours, 4 rides up to 8 hours and 5 rides above that.",
    explains: (step) =>
      isFlexible(step) && keepsItsRides(step) && (isStep(step, 6, 6.5) || isStep(step, 8, 8.5)),
  },
  {
    id: "few-hours-hold-one-more-ride",
    inputs: [
      "week.weeklyHoursLimit",
      "week.longestWorkoutHours",
      "limits.rules[fixed-ride].minutes",
    ],
    place: "Weeks of up to 6 hours.",
    reason:
      "Every planned ride needs 30 minutes and the long ride needs 60. When few hours are left, a longer week, long ride or group ride adds a ride, takes one away or turns one into a long ride.",
    explains: (step) =>
      step.pair.before.card.weeklyMinutesLimit <= MINUTES_OF_A_SMALL_WEEK &&
      keepsItsRides(step) &&
      changes(step, ridesByWeek, longRides),
  },
  {
    id: "one-more-ride-day",
    inputs: ["week[fixed].usableWeekdays"],
    place: "4 to 5 ride days.",
    reason:
      "The planner fills every ride day up to five, and splits the same hours over one more ride.",
    explains: (step) =>
      step.to <= MOST_RIDES_A_WEEK && keepsItsRides(step) && changes(step, ridesByWeek),
  },
  {
    id: "hard-ride-gets-its-hard-part",
    inputs: LIMITS_THE_MINUTES,
    place: "A limit of 20 to 25 minutes.",
    reason:
      "A hard ride of less than 25 minutes has no hard part: it keeps its name, and its content is an endurance ride.",
    explains: (step) => isStep(step, 20, 25) && keepsItsRides(step) && changes(step, hardRides),
  },
  {
    id: "limit-leaves-only-short-rides",
    inputs: LIMITS_THE_MINUTES,
    place: "Limits of up to 40 minutes.",
    reason:
      "Five minutes are a large part of such a ride, and in a hard ride all of them go into the hard part.",
    explains: (step) => step.to <= LIMIT_THAT_LEAVES_SHORT_RIDES && keepsItsRides(step),
  },
  {
    id: "an-hour-holds-the-test-and-the-long-ride",
    inputs: LIMITS_THE_MINUTES,
    place: "A limit of 55 to 60 minutes.",
    reason: "The fitness test and the long ride both need 60 minutes.",
    explains: (step) =>
      isStep(step, 55, 60) && keepsItsRides(step) && changes(step, longRides, fitnessTests),
  },
  {
    id: "one-weekday-decides-the-whole-flexible-week",
    inputs: NAMES_A_LIMITED_WEEKDAY,
    place:
      "Any weekday with a minute limit or without hard rides, in flexible weeks. A blocked weekday makes no jump there today.",
    reason:
      "The rides of a flexible week have no day, so the planner applies the strictest weekday to all of them. One short weekday makes every ride short, and one weekday without hard rides takes every hard ride away, while six other days are free.",
    explains: (step) =>
      isFlexible(step) && keepsItsRides(step) && changes(step, longestRide, hardRides),
  },
  {
    id: "weekday-takes-or-gives-a-ride",
    inputs: ["limits.rules[weekday-unavailable].day", "limits.rules[fixed-ride].day"],
    place: "A ride day that becomes blocked or free, and any day that gets a group ride.",
    reason:
      "A week has at most five rides, so one ride is a fifth of the week or more. The other rides share its time, and without it a second hard ride can lose its day.",
    explains: (step) => keepsItsRides(step) && changes(step, ridesByWeek, longRides, hardRides),
  },
  {
    id: "group-ride-takes-half-of-a-small-week",
    inputs: ["limits.rules[fixed-ride].day"],
    place: "A group ride of 90 minutes in weeks of up to 3 hours.",
    reason:
      "The group ride takes half of the hours or more. What is left holds no long ride, and up to two rides fewer.",
    explains: (step) =>
      step.pair.before.card.weeklyMinutesLimit <= 2 * GROUP_RIDE_MINUTES &&
      ridesMovedAWeek(step) <= 2 &&
      changes(step, ridesByWeek, longRides),
  },
  {
    id: "weekday-loses-its-hard-ride",
    inputs: ["limits.rules[hard-weekday].day"],
    place: "A ride day that held one of the hard rides.",
    reason:
      "The planner looks for another ride day. The first hard ride may stand next to the long ride, but a second one may not, and hard rides never stand next to each other. Without such a day the week has one hard ride less.",
    explains: (step) => keepsItsRides(step) && changes(step, hardRides),
  },
  {
    id: "short-weekday-gives-its-time-to-the-other-rides",
    inputs: ["limits.rules[weekday-duration].day"],
    place: "A ride day that allows only 30 minutes.",
    reason:
      "One ride of the week becomes short and the others share its time. When the day held the long ride, that ride moves to another day. When it held a hard ride, the hard ride becomes short.",
    explains: (step) =>
      !isFlexible(step) &&
      keepsItsRides(step) &&
      changes(step, shortRides, longRides, hardRideMinutes),
  },
];

export function switchPointFor(step: SweptStep): SwitchPoint | null {
  return (
    SWITCH_POINTS.find(({ inputs, explains }) => inputs.includes(step.input) && explains(step)) ??
    null
  );
}
