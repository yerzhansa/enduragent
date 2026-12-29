import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { loadOf } from "../../../src/plan-scorecard/intensity.js";
import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import type { CheckResult } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  at,
  easyRide,
  effort,
  keyRide,
  SATURDAY,
  sets,
  SUNDAY,
  TUESDAY,
  writtenPlan,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import type { Effort, ScorecardPlan, Weekday } from "../../../src/plan-scorecard/plan.js";

export function runCheck(id: string, { plan, athlete }: WrittenPlan): CheckResult {
  const check = QUALITY_CHECKS.find((candidate) => candidate.id === id);
  if (check === undefined) throw new Error(`No quality check is called ${id}.`);
  return check.run(plan, athlete, PROVISIONAL_THRESHOLDS);
}

export const brokenPromisesOf = ({ plan, athlete }: WrittenPlan): string[] =>
  PROMISE_CHECKS.filter(
    (check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result === "fail",
  ).map(({ id }) => id);

export function resultOf(id: string, written: WrittenPlan): string {
  const outcome = runCheck(id, written);
  switch (outcome.result) {
    case "pass":
      return "pass";
    case "fail":
      return `fail ${[...new Set(outcome.violations.map(({ place }) => place.week ?? "plan"))].join(" ")}`;
    case "not-applicable":
      return "not-applicable";
    case "not-measurable":
      return `missing: ${outcome.missing}`;
  }
}

export const NO_STEPS = "missing: the steps of a hard ride";
export const NO_LOAD = "missing: the steps of each ride";

export const RIDER: AthleteCard = {
  weeklyMinutesLimit: 900,
  longestRideMinutes: 360,
  rideDays: { kind: "chosen", weekdays: [2, 3, 4, 6, 7] },
  rules: [],
  maxHardSessionsPerWeek: null,
  goal: { kind: "focus", focus: "general", weeks: 12 },
  recentRiding: "regular",
  ftpWatts: null,
};

export const riders = (
  weeks: readonly (readonly WrittenRide[])[],
  athlete: Partial<AthleteCard> = {},
): WrittenPlan => ({
  plan: writtenPlan(
    "Plan for a test",
    weeks.map((rides) => ({ rides })),
  ),
  athlete: {
    ...RIDER,
    goal: { kind: "focus", focus: "general", weeks: weeks.length },
    ...athlete,
  },
});

export const intervals = (
  count: number,
  minutes: number,
  percent: number,
  weekday: Weekday = TUESDAY,
  rest = 4,
): WrittenRide =>
  keyRide(
    weekday,
    `${count} x ${minutes} min at ${percent}%`,
    sets(count, [effort(minutes, at(percent))], rest),
    { warmUp: 15, coolDown: 10 },
  );

export const easy = (minutes: number): WrittenRide => easyRide(SATURDAY, minutes);
export const long = (minutes: number): WrittenRide => easyRide(SUNDAY, minutes, "Long ride");

export const groupRide = (weekday: Weekday, minutes: number): WrittenRide => ({
  ...easyRide(weekday, minutes, "Group ride"),
  role: "group-ride",
});

export const groupRideRule = (
  weekday: Weekday,
  minutes: number,
  effort: Effort = "easy",
): AthleteRule => ({ kind: "group-ride", weekday, minutes, effort });

export const upTo = (minutes: number, from: string | null, to: string | null): AthleteRule => ({
  kind: "dates-minutes",
  from,
  to,
  minutes,
});

export const upToOn = (weekday: Weekday, minutes: number): AthleteRule => ({
  kind: "weekday-minutes",
  weekday,
  minutes,
});

export const daysOff = (from: string, to: string = from): AthleteRule => ({
  kind: "dates-blocked",
  from,
  to,
});

export const loadOfTheFirstWeek = ({ weeks: [first] }: ScorecardPlan): number =>
  first.sessions.reduce((sum, ride) => sum + loadOf(ride, PROVISIONAL_THRESHOLDS).load, 0);

export const loadOfEasyMinutes = (minutes: number): number =>
  loadOfTheFirstWeek(riders([[easy(minutes)]]).plan);
