import { loadOf, POWER_ZONES } from "../intensity.js";
import type { PlanWeek, ScorecardPlan } from "../plan.js";
import { sessionsOf } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { structureApart, type AthletePlan } from "./structure-apart.js";
import {
  matchedSessions,
  onAnotherWeekday,
  sessionKindOf,
  shareApart,
  zonesOf,
  type MatchedSessions,
} from "./session-matching.js";

export const SMOOTH_PARTS = ["load-shape", "session-content", "intensity-mix"] as const;
export const TRAINING_PARTS = [...SMOOTH_PARTS, "structure"] as const;
export const DISTANCE_PARTS = [...TRAINING_PARTS, "calendar"] as const;

export type TrainingPart = (typeof TRAINING_PARTS)[number];
export type DistancePart = (typeof DISTANCE_PARTS)[number];

export type PartDistance =
  | { readonly result: "measured"; readonly value: number }
  | { readonly result: "not-measurable"; readonly missing: string };

export type PlanDistance = Readonly<Record<TrainingPart, number>> & {
  readonly calendar: PartDistance;
};

function weekLoad(week: PlanWeek | undefined, thresholds: Thresholds): number {
  return (week?.sessions ?? []).reduce((sum, session) => sum + loadOf(session, thresholds).load, 0);
}

function loadShapeApart(left: ScorecardPlan, right: ScorecardPlan, thresholds: Thresholds): number {
  const weeks = Math.max(left.weeks.length, right.weeks.length);
  if (weeks === 0) return 0;
  const apart = Array.from({ length: weeks }, (_, index) =>
    shareApart(weekLoad(left.weeks[index], thresholds), weekLoad(right.weeks[index], thresholds)),
  );
  return apart.reduce((sum, share) => sum + share, 0) / weeks;
}

function sessionContentApart({ pairs, difference, unmatched }: MatchedSessions): number {
  const compared = pairs.length + unmatched;
  return compared === 0 ? 0 : (difference + unmatched) / compared;
}

type Amounts = ReadonlyMap<string, number>;

function sharesApart(left: Amounts, right: Amounts): number {
  const total = (amounts: Amounts) => [...amounts.values()].reduce((sum, each) => sum + each, 0);
  const [ofLeft, ofRight] = [total(left), total(right)];
  if (ofLeft === 0 || ofRight === 0) return ofLeft === ofRight ? 0 : 1;
  const names = new Set([...left.keys(), ...right.keys()]);
  return (
    [...names].reduce(
      (sum, name) =>
        sum + Math.abs((left.get(name) ?? 0) / ofLeft - (right.get(name) ?? 0) / ofRight),
      0,
    ) / 2
  );
}

function amountsOf(plan: ScorecardPlan, thresholds: Thresholds) {
  const zones = new Map<string, number>();
  const kinds = new Map<string, number>();
  const add = (amounts: Map<string, number>, name: string, amount: number) =>
    amounts.set(name, (amounts.get(name) ?? 0) + amount);
  for (const { session } of sessionsOf(plan)) {
    const minutes = zonesOf(session, thresholds);
    for (const zone of POWER_ZONES) add(zones, zone, minutes[zone]);
    add(kinds, sessionKindOf(session, thresholds), 1);
  }
  return { zones, kinds };
}

function intensityMixApart(
  left: ScorecardPlan,
  right: ScorecardPlan,
  thresholds: Thresholds,
): number {
  const [ofLeft, ofRight] = [amountsOf(left, thresholds), amountsOf(right, thresholds)];
  return Math.max(
    sharesApart(ofLeft.zones, ofRight.zones),
    sharesApart(ofLeft.kinds, ofRight.kinds),
  );
}

function calendarApart({ pairs }: MatchedSessions): PartDistance {
  if (pairs.length === 0) return { result: "not-measurable", missing: "rides of the same kind" };
  if (pairs.some((pair) => pair.some(({ date }) => date === null)))
    return { result: "not-measurable", missing: "the day of each ride" };
  const moved = pairs.filter(([left, right]) => onAnotherWeekday(left, right)).length;
  return { result: "measured", value: moved / pairs.length };
}

export function planDistance(
  left: AthletePlan,
  right: AthletePlan,
  thresholds: Thresholds,
): PlanDistance {
  const matched = matchedSessions(left.plan, right.plan, thresholds);
  return {
    "load-shape": loadShapeApart(left.plan, right.plan, thresholds),
    "session-content": sessionContentApart(matched),
    "intensity-mix": intensityMixApart(left.plan, right.plan, thresholds),
    structure: structureApart(left, right, thresholds),
    calendar: calendarApart(matched),
  };
}
