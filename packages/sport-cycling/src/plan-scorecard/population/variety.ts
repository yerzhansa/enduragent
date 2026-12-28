import {
  DISTANCE_PARTS,
  planDistance,
  TRAINING_PARTS,
  type DistancePart,
  type PlanDistance,
} from "../distance/plan-distance.js";
import { notMeasurable } from "../outcome.js";
import { judgedRelation } from "../relations/relation-result.js";
import type { Thresholds } from "../thresholds/index.js";
import type { ComparedAthletes, PopulationRule } from "./population-rule.js";

interface MeasuredPair {
  readonly pair: ComparedAthletes;
  readonly distance: PlanDistance;
}

function valueOf(distance: PlanDistance, part: DistancePart): number | null {
  if (part !== "calendar") return distance[part];
  return distance.calendar.result === "measured" ? distance.calendar.value : null;
}

function averageOf(measured: readonly MeasuredPair[], part: DistancePart): number | null {
  const values = measured.flatMap(({ distance }) => valueOf(distance, part) ?? []);
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function varietyRatio(far: number, near: number): number | null {
  if (far === 0) return 0;
  return near === 0 ? null : far / near;
}

function closestIn(measured: readonly MeasuredPair[], part: DistancePart): ComparedAthletes {
  return measured.reduce((closest, next) =>
    (valueOf(next.distance, part) ?? 1) < (valueOf(closest.distance, part) ?? 1) ? next : closest,
  ).pair;
}

export const plansFollowTheAthlete: PopulationRule = {
  id: "plans-follow-the-athlete",
  blocks: false,
  because:
    "Measured: no trusted plans show how large the ratio should be, so a low ratio is a number to improve and blocks nothing.",
  statement:
    "Plans of very different athletes are much further apart than plans of almost identical athletes.",
  run: ({ veryDifferent, almostTheSame }, thresholds: Thresholds) => {
    const measure = (pairs: readonly ComparedAthletes[]) =>
      pairs.map((pair) => ({ pair, distance: planDistance(...pair.plans, thresholds) }));
    const [farPairs, nearPairs] = [measure(veryDifferent), measure(almostTheSame)];
    if (farPairs.length === 0) return notMeasurable("pairs of very different athletes");
    if (nearPairs.length === 0) return notMeasurable("pairs of almost identical athletes");
    const { value, unit, source } = thresholds.relations.farOverNear;
    const parts = DISTANCE_PARTS.flatMap((part) => {
      const [far, near] = [averageOf(farPairs, part), averageOf(nearPairs, part)];
      return far === null || near === null
        ? []
        : [{ part, far, near, ratio: varietyRatio(far, near) }];
    });
    const measures = Object.fromEntries(
      parts.flatMap(({ part, far, near, ratio }) => [
        [`${part}: very different`, far],
        [`${part}: almost the same`, near],
        ...(ratio === null ? [] : [[`${part}: ratio`, ratio] as const]),
      ]),
    );
    const training: readonly DistancePart[] = TRAINING_PARTS;
    const violations = parts.flatMap(({ part, ratio }) => {
      if (!training.includes(part) || ratio === null || ratio >= value) return [];
      const { athletes, inputs } = closestIn(farPairs, part);
      return [
        {
          part,
          athletes,
          inputs,
          problem: `the plans of different athletes are too much alike in ${part}`,
          measured: ratio,
          expected: { atLeast: value },
          unit,
          source,
        },
      ];
    });
    return judgedRelation(violations, measures);
  },
};
