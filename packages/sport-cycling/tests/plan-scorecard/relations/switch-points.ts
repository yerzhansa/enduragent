import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { datedSessionsOf, sessionsOf } from "../../../src/plan-scorecard/sessions.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { INPUT_SWEEPS, type SweptStep } from "./input-sweeps.js";

export interface SwitchPoint {
  readonly id: string;
  readonly inputs: readonly string[];
  readonly place: string;
  readonly reason: string;
  readonly explains: (step: SweptStep) => boolean;
}

const LONGEST_EVENT_PLAN = 24;
const EVENT_PLAN_WHERE_A_WEEK_IS_MUCH = 10;
const EVENT_PLAN_WHERE_A_DAY_IS_MUCH = 4;

const ridesByWeek = ({ weeks }: ScorecardPlan) =>
  weeks.map(({ sessions }) => sessions.length).join(" ");
const longRides = (plan: ScorecardPlan) =>
  sessionsOf(plan).filter(({ session }) => session.name === "Long ride").length;
const hardRides = (plan: ScorecardPlan) =>
  sessionsOf(plan).filter(({ session }) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard")
    .length;
const fitnessTests = (plan: ScorecardPlan) =>
  sessionsOf(plan).filter(({ session }) => session.role === "fitness-test").length;
const isFlexible = (plan: ScorecardPlan) => datedSessionsOf(plan).length < sessionsOf(plan).length;
const isStep = ({ from, to }: SweptStep, low: number, high: number) => from === low && to === high;

const isALargePart = ({ input, from, to }: SweptStep) =>
  INPUT_SWEEPS[input].hasAmounts &&
  (to - from) / to > PROVISIONAL_THRESHOLDS.relations.largestSmallStep.value;

export const SWITCH_POINTS: readonly SwitchPoint[] = [
  {
    id: "the-step-is-a-large-part-of-the-answer",
    inputs: Object.keys(INPUT_SWEEPS),
    place:
      "Up from 1 hour, from 5 and 10 minutes, from 1 and 2 ride days, and from 1 and 2 hard sessions.",
    reason:
      "The step itself is more than a quarter of the new answer, so a plan that follows it changes as much.",
    explains: isALargePart,
  },
  {
    id: "event-too-far-away",
    inputs: ["goal[event].date"],
    place: "The event moves from 24 weeks away to 24 weeks and a day.",
    reason:
      "The planner makes no event plan of more than 24 weeks. One day later the athlete gets a 12-week base plan without the event.",
    explains: ({ before, after }) =>
      before.weeks.length === LONGEST_EVENT_PLAN && after.weeks.length < before.weeks.length,
  },
  {
    id: "event-plan-gets-one-more-week",
    inputs: ["goal[event].date"],
    place: "Every seventh day, in event plans of up to 10 weeks.",
    reason:
      "One more week is a large part of a short plan, and its week kinds are dealt out again.",
    explains: ({ before, after }) =>
      after.weeks.length === before.weeks.length + 1 &&
      after.weeks.length <= EVENT_PLAN_WHERE_A_WEEK_IS_MUCH,
  },
  {
    id: "last-days-before-the-event-move",
    inputs: ["goal[event].date"],
    place: "Any day, in event plans of up to 4 weeks.",
    reason:
      "Rides in the last six days before the event take at most 45 minutes. In a short plan each day decides whether a long ride keeps its full length.",
    explains: ({ before, after }) =>
      after.weeks.length === before.weeks.length &&
      after.weeks.length <= EVENT_PLAN_WHERE_A_DAY_IS_MUCH,
  },
  {
    id: "flexible-week-gets-one-more-ride",
    inputs: ["week.weeklyHoursLimit"],
    place: "6 to 6.5 hours and 8 to 8.5 hours, in flexible weeks.",
    reason:
      "A flexible week has 3 rides up to 6 hours, 4 rides up to 8 hours and 5 rides above that.",
    explains: (step) => isFlexible(step.after) && (isStep(step, 6, 6.5) || isStep(step, 8, 8.5)),
  },
  {
    id: "few-hours-hold-one-more-ride",
    inputs: ["week.weeklyHoursLimit"],
    place: "Below 5 hours a week.",
    reason:
      "Every planned ride needs 30 minutes and the long ride needs 60, so each half hour can add a ride or turn one into a long ride.",
    explains: ({ to, before, after }) =>
      to <= 5 &&
      (ridesByWeek(before) !== ridesByWeek(after) || longRides(before) !== longRides(after)),
  },
  {
    id: "one-more-ride-day",
    inputs: ["week[fixed].usableWeekdays"],
    place: "3 to 4 ride days and 4 to 5 ride days.",
    reason:
      "The planner fills every ride day up to five, and splits the same hours over one more ride.",
    explains: ({ to, before, after }) => to <= 5 && ridesByWeek(before) !== ridesByWeek(after),
  },
  {
    id: "hard-ride-gets-its-hard-part",
    inputs: ["limits.rules[max-duration].minutes", "limits.rules[weekday-duration].minutes"],
    place: "A limit of 20 to 25 minutes.",
    reason:
      "A hard ride of less than 25 minutes has no hard part: it keeps its name, and its content is an endurance ride.",
    explains: (step) => isStep(step, 20, 25) && hardRides(step.after) > hardRides(step.before),
  },
  {
    id: "an-hour-holds-the-test-and-the-long-ride",
    inputs: ["limits.rules[max-duration].minutes", "limits.rules[weekday-duration].minutes"],
    place: "A limit of 55 to 60 minutes.",
    reason: "The fitness test and the long ride both need 60 minutes.",
    explains: (step) =>
      isStep(step, 55, 60) &&
      (longRides(step.after) > longRides(step.before) ||
        fitnessTests(step.after) > fitnessTests(step.before)),
  },
];

export function switchPointFor(step: SweptStep): SwitchPoint | null {
  return (
    SWITCH_POINTS.find(({ inputs, explains }) => inputs.includes(step.input) && explains(step)) ??
    null
  );
}
