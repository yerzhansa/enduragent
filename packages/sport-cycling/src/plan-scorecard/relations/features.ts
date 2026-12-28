import type { AthleteCard } from "../athlete.js";
import { dayNumber, weekdayOf } from "../civil-date.js";
import { groupRidesOn } from "../day-limits.js";
import { longestEffortOf } from "../distance/session-matching.js";
import { effortOf, loadOf } from "../intensity.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "../plan.js";
import type { MeasureUnit } from "../result.js";
import { minutesInWeek } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";

export interface PlanFeature {
  readonly name: string;
  readonly unit: MeasureUnit;
  readonly over: "sum" | "most";
  readonly inWeek: (week: PlanWeek, card: AthleteCard, thresholds: Thresholds) => number;
}

const most = (values: readonly number[]) => Math.max(0, ...values);
const count = (week: PlanWeek, matches: (session: PlanSession) => boolean) =>
  week.sessions.filter(matches).length;

const loadInWeek = (week: PlanWeek, thresholds: Thresholds) =>
  week.sessions.reduce((sum, session) => sum + loadOf(session, thresholds).load, 0);

export const RIDING_TIME: PlanFeature = {
  name: "riding time",
  unit: "minutes",
  over: "sum",
  inWeek: minutesInWeek,
};

export const TRAINING_LOAD: PlanFeature = {
  name: "training load",
  unit: "load",
  over: "sum",
  inWeek: (week, _card, thresholds) => loadInWeek(week, thresholds),
};

export const LONGEST_RIDE: PlanFeature = {
  name: "longest ride",
  unit: "minutes",
  over: "most",
  inWeek: (week) =>
    most(week.sessions.filter(({ role }) => role !== "event").map(({ minutes }) => minutes)),
};

export const HARD_SESSIONS: PlanFeature = {
  name: "number of hard sessions",
  unit: "sessions",
  over: "sum",
  inWeek: (week, _card, thresholds) =>
    count(week, (session) => effortOf(session, thresholds) === "hard"),
};

export const LONGEST_EFFORT: PlanFeature = {
  name: "longest hard effort",
  unit: "minutes",
  over: "most",
  inWeek: (week, _card, thresholds) =>
    most(
      week.sessions
        .filter(({ role }) => role === "training")
        .map((session) => longestEffortOf(session, thresholds)),
    ),
};

export const PLAN_WEEKS: PlanFeature = {
  name: "plan length",
  unit: "weeks",
  over: "sum",
  inWeek: () => 1,
};

export const FIRST_DAY: PlanFeature = {
  name: "first day of the plan",
  unit: "days",
  over: "most",
  inWeek: ({ number, start }) => (number === 1 ? dayNumber(start) : 0),
};

export const EVENTS: PlanFeature = {
  name: "number of events",
  unit: "sessions",
  over: "sum",
  inWeek: (week) => count(week, ({ role }) => role === "event"),
};

export const FITNESS_TESTS: PlanFeature = {
  name: "number of fitness tests",
  unit: "sessions",
  over: "sum",
  inWeek: (week) => count(week, ({ role }) => role === "fitness-test"),
};

export const RIDES_WITHOUT_A_DAY: PlanFeature = {
  name: "number of rides without a day",
  unit: "sessions",
  over: "sum",
  inWeek: (week) => count(week, ({ date }) => date === null),
};

export const GROUP_RIDE_TIME: PlanFeature = {
  name: "group ride time",
  unit: "minutes",
  over: "sum",
  inWeek: (week) =>
    week.sessions
      .filter(({ role }) => role === "group-ride")
      .reduce((sum, { minutes }) => sum + minutes, 0),
};

export const HARD_GROUP_RIDES: PlanFeature = {
  name: "number of hard group rides",
  unit: "sessions",
  over: "sum",
  inWeek: (week, _card, thresholds) =>
    count(
      week,
      (session) => session.role === "group-ride" && effortOf(session, thresholds) === "hard",
    ),
};

export const GROUP_RIDES_ON_THEIR_DAY: PlanFeature = {
  name: "number of group rides on the athlete's day",
  unit: "sessions",
  over: "sum",
  inWeek: (week, card) =>
    count(
      week,
      ({ role, date }) =>
        role === "group-ride" && date !== null && groupRidesOn(card, weekdayOf(date)).length > 0,
    ),
};

function toHundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

export function featureByWeek(
  feature: PlanFeature,
  plan: ScorecardPlan,
  card: AthleteCard,
  thresholds: Thresholds,
): number[] {
  return plan.weeks.map((week) => toHundredths(feature.inWeek(week, card, thresholds)));
}

export function wholePlan({ over }: PlanFeature, byWeek: readonly number[]): number {
  return over === "sum"
    ? toHundredths(byWeek.reduce((sum, value) => sum + value, 0))
    : most(byWeek);
}
