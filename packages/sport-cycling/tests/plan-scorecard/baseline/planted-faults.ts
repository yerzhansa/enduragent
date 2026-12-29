import type { PlanStep, PlanWeek, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { at } from "../plans/written-plan.js";
import type { Input } from "../relations/input-edits.js";

export interface HitAthletes {
  readonly name: string;
  readonly hits: (input: Input) => boolean;
}

export const PERCENT_NOBODY_CAN_HOLD = 150;

const { enduranceUpTo } = PROVISIONAL_THRESHOLDS.intensity;

const hasRule = ({ limits }: Input, kind: string) =>
  limits.rules.some((rule) => rule.kind === kind);

export const HIT_ATHLETES: readonly HitAthletes[] = [
  {
    name: "for an event with a fitness test first",
    hits: ({ goal, overrides }) => goal.kind === "event" && overrides.ftp?.kind === "test-first",
  },
  {
    name: "for a minute limit on one date beside dates without hard riding",
    hits: (input) => hasRule(input, "date-duration") && hasRule(input, "no-hard-training"),
  },
  {
    name: "for 14 hours a week or more beside dates without hard riding",
    hits: (input) => input.week.weeklyHoursLimit >= 14 && hasRule(input, "no-hard-training"),
  },
];

const tooHard = (step: PlanStep): PlanStep =>
  step.target.kind === "steady" && step.target.percent > enduranceUpTo.value
    ? { ...step, target: at(PERCENT_NOBODY_CAN_HOLD) }
    : step;

const withTooHardRides = (week: PlanWeek): PlanWeek => ({
  ...week,
  sessions: week.sessions.map((ride) => ({ ...ride, steps: ride.steps?.map(tooHard) ?? null })),
});

export const withHardRidesNobodyCanRide = (plan: ScorecardPlan): ScorecardPlan => ({
  ...plan,
  weeks: plan.weeks.map(withTooHardRides),
});

export const withThemOnlyInTheLastWeek = (plan: ScorecardPlan): ScorecardPlan => ({
  ...plan,
  weeks: [...plan.weeks.slice(0, -1), ...plan.weeks.slice(-1).map(withTooHardRides)],
});
