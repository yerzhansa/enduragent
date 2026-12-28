import type { AthleteCard } from "../athlete.js";
import { DAYS_IN_A_WEEK, daysFrom } from "../civil-date.js";
import type { AthletePlan } from "../distance/structure-apart.js";
import { notApplicable, notMeasurable, WHOLE_PLAN } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { EvidenceSource, Violation } from "../result.js";
import { sessionsOf } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import {
  judgedRelation,
  type InputChange,
  type PairResult,
  type PairViolation,
} from "./relation-result.js";

export interface PlannedAthlete {
  readonly card: AthleteCard;
  readonly plan: ScorecardPlan | null;
}

export interface PlanPair {
  readonly athlete: string;
  readonly change: InputChange;
  readonly before: PlannedAthlete;
  readonly after: PlannedAthlete;
}

export interface ComparedPlans {
  readonly before: AthletePlan;
  readonly after: AthletePlan;
}

export type PairRuleKind =
  | "must-change"
  | "must-not-change"
  | "never-less"
  | "extreme"
  | "stability";

export interface PairRule {
  readonly id: string;
  readonly kind: PairRuleKind;
  readonly blocks: boolean;
  readonly because: string;
  readonly statement: string;
  readonly run: (pair: PlanPair, thresholds: Thresholds) => PairResult;
}

export function changedAnswer({ input, to }: InputChange): EvidenceSource {
  return { kind: "athlete-answer", answer: `${input} is now ${to}` };
}

export function foundIn(pair: PlanPair, violation: Violation): PairViolation {
  return { ...violation, athlete: pair.athlete, change: pair.change };
}

type Side = "before" | "after";

export type WhyNot = (plans: ComparedPlans, thresholds: Thresholds) => string | null;

export const alwaysApplies: WhyNot = () => null;

export const pastTheLongestEventPlan: WhyNot = ({ before, after }, { promises }) => {
  const isPast = [before, after].some(({ card, plan }) => {
    const [first] = plan.weeks;
    if (card.goal.kind !== "event" || first === undefined) return false;
    const weeks = Math.ceil((daysFrom(first.start, card.goal.date) + 1) / DAYS_IN_A_WEEK);
    return weeks > promises.longestEventPlan.value;
  });
  return isPast ? "The event is too far away for an event plan." : null;
};

export function comparing(
  needsAPlan: readonly Side[],
  compare: (plans: ComparedPlans, pair: PlanPair, thresholds: Thresholds) => PairResult,
): PairRule["run"] {
  return (pair, thresholds) => {
    const { before, after, change } = pair;
    if (before.plan !== null && after.plan !== null)
      return [before.plan, after.plan].every((plan) => sessionsOf(plan).length === 0)
        ? notMeasurable("a ride in one of the two plans")
        : compare(
            {
              before: { card: before.card, plan: before.plan },
              after: { card: after.card, plan: after.plan },
            },
            pair,
            thresholds,
          );
    const lost: Side = before.plan === null ? "before" : "after";
    const other = lost === "before" ? after.plan : before.plan;
    if (other === null) return notApplicable("Neither answer has a plan.");
    if (!needsAPlan.includes(lost))
      return notApplicable("Only one of the two answers has a plan to measure.");
    const violation = foundIn(pair, {
      place: WHOLE_PLAN,
      problem: `there is no plan ${lost} the change, although there is one ${lost === "before" ? "after" : "before"} it`,
      measured: 0,
      expected: { atLeast: other.weeks.length },
      unit: "weeks",
      source: changedAnswer(change),
    });
    return judgedRelation([violation], { compared: 1 });
  };
}
