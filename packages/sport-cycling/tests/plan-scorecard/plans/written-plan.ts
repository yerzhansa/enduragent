import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter, DAYS_IN_A_WEEK } from "../../../src/plan-scorecard/civil-date.js";
import type {
  PlanSession,
  PlanStep,
  ScorecardPlan,
  SessionRole,
  StepTarget,
  Weekday,
} from "../../../src/plan-scorecard/plan.js";

export const PLAN_START = "1999-01-04";

export interface WrittenPlan {
  readonly plan: ScorecardPlan;
  readonly athlete: AthleteCard;
}

export interface WrittenRide {
  readonly weekday: Weekday;
  readonly name: string;
  readonly role: SessionRole;
  readonly minutes: number;
  readonly steps: readonly PlanStep[] | null;
}

interface WrittenWeek {
  readonly rides: readonly WrittenRide[];
  readonly phase?: string;
  readonly easier?: boolean;
}

export const TUESDAY = 2;
export const WEDNESDAY = 3;
export const THURSDAY = 4;
export const SATURDAY = 6;
export const SUNDAY = 7;

const EASY_PERCENT = 65;
const REST_PERCENT = 50;

export const at = (percent: number): StepTarget => ({ kind: "steady", percent });
export const between = (low: number, high: number): StepTarget => ({ kind: "range", low, high });

export function effort(minutes: number, target: StepTarget): PlanStep {
  return { minutes, target };
}

export function sets(
  count: number,
  work: readonly PlanStep[],
  restMinutes: number,
): readonly PlanStep[] {
  return Array.from({ length: count }, () => [
    ...work,
    { minutes: restMinutes, target: at(REST_PERCENT) },
  ]).flat();
}

function minutesOf(steps: readonly PlanStep[]): number {
  return steps.reduce((sum, step) => sum + step.minutes, 0);
}

export function keyRide(
  weekday: Weekday,
  name: string,
  work: readonly PlanStep[],
  around: { readonly warmUp: number; readonly coolDown: number },
  role: SessionRole = "training",
): WrittenRide {
  const steps: readonly PlanStep[] = [
    { minutes: around.warmUp, target: { kind: "ramp", from: 50, to: 75 } },
    ...work,
    { minutes: around.coolDown, target: at(REST_PERCENT) },
  ];
  return { weekday, name, role, minutes: minutesOf(steps), steps };
}

export function easyRide(weekday: Weekday, minutes: number, name = "Easy ride"): WrittenRide {
  return {
    weekday,
    name,
    role: "training",
    minutes,
    steps: [{ minutes, target: at(EASY_PERCENT) }],
  };
}

export function eventRide(weekday: Weekday, name: string, minutes: number): WrittenRide {
  return { weekday, name, role: "event", minutes, steps: null };
}

export function sessionOf(ride: WrittenRide, week: number, start: string): PlanSession {
  return {
    id: `week-${week}-day-${ride.weekday}`,
    name: ride.name,
    role: ride.role,
    date: dateAfter(start, ride.weekday - 1),
    minutes: ride.minutes,
    steps: ride.steps,
    statedEffort: null,
    claimedPurpose: null,
  };
}

export function writtenPlan(title: string, weeks: readonly WrittenWeek[]): ScorecardPlan {
  return {
    title,
    weeks: weeks.map((week, index) => {
      const start = dateAfter(PLAN_START, index * DAYS_IN_A_WEEK);
      return {
        number: index + 1,
        start,
        end: dateAfter(start, DAYS_IN_A_WEEK - 1),
        sessions: week.rides.map((ride) => sessionOf(ride, index + 1, start)),
        claimedPhase: week.phase ?? null,
        claimedEasier: week.easier ?? false,
      };
    }),
  };
}
