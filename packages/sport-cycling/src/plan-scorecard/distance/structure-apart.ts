import type { AthleteCard } from "../athlete.js";
import type { HardSessionType } from "../hard-session-type.js";
import type { ScorecardPlan } from "../plan.js";
import { planStructureOf, type WeekKind } from "../plan-structure.js";
import type { Thresholds } from "../thresholds/index.js";

export interface AthletePlan {
  readonly card: AthleteCard;
  readonly plan: ScorecardPlan;
}

interface PlacedWeek {
  readonly kind: WeekKind;
  readonly phaseWork: ReadonlySet<HardSessionType>;
}

const NO_WORK: ReadonlySet<HardSessionType> = new Set();

function placedWeeks({ card, plan }: AthletePlan, thresholds: Thresholds): PlacedWeek[] {
  const { weeks } = planStructureOf(plan, card, thresholds);
  const workIn = new Map<number, Set<HardSessionType>>();
  for (const { phase, hardTypes } of weeks)
    if (phase !== null) workIn.set(phase, new Set([...(workIn.get(phase) ?? []), ...hardTypes]));
  return weeks.map(({ kind, phase }) => ({
    kind,
    phaseWork: (phase === null ? undefined : workIn.get(phase)) ?? NO_WORK,
  }));
}

function workApart(
  left: ReadonlySet<HardSessionType>,
  right: ReadonlySet<HardSessionType>,
): number {
  const all = new Set([...left, ...right]);
  const shared = [...left].filter((type) => right.has(type)).length;
  return all.size === 0 ? 0 : 1 - shared / all.size;
}

export function structureApart(
  left: AthletePlan,
  right: AthletePlan,
  thresholds: Thresholds,
): number {
  const [ofLeft, ofRight] = [placedWeeks(left, thresholds), placedWeeks(right, thresholds)];
  const length = Math.max(ofLeft.length, ofRight.length);
  if (length === 0) return 0;
  const apart = Array.from({ length }, (_, index) => {
    const [one, other] = [ofLeft.at(index), ofRight.at(index)];
    return one === undefined || other === undefined || one.kind !== other.kind
      ? 1
      : workApart(one.phaseWork, other.phaseWork);
  });
  return apart.reduce((sum, week) => sum + week, 0) / length;
}
