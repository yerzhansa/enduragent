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
import type { Threshold } from "../thresholds/threshold.js";
import type {
  ComparedAthletes,
  FarPairs,
  PopulationRule,
  PopulationViolation,
} from "./population-rule.js";

interface MeasuredPair {
  readonly pair: ComparedAthletes;
  readonly distance: PlanDistance;
}

interface PartDistance {
  readonly part: DistancePart;
  readonly far: number;
  readonly near: number;
}

const FAR_PAIRS: Readonly<Record<FarPairs, string>> = {
  veryDifferent: "very different athletes",
  sameHours: "athletes with the same hours and another goal and riding",
};

const ROUNDING_NOISE = 1e-9;

const HOW_TO_READ_A_PASS =
  "So can a planner that follows goal and usual riding the wrong way round, or that sees them only for athletes with an event. The compared athletes have no limits on days or dates and no group rides, so a planner that is wrong only for athletes with one of these can pass. A planner with only a few plans can pass too, and a higher ratio is not always better: a planner that ignores an answer can score higher than one that follows it.";

function valueOf(distance: PlanDistance, part: DistancePart): number | null {
  if (part !== "calendar") return distance[part];
  return distance.calendar.result === "measured" ? distance.calendar.value : null;
}

function averageOf(pairs: readonly MeasuredPair[], part: DistancePart): number | null {
  const values = pairs.flatMap(({ distance }) => valueOf(distance, part) ?? []);
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function closestIn(pairs: readonly MeasuredPair[], part: DistancePart): ComparedAthletes {
  return pairs.reduce((closest, next) =>
    (valueOf(next.distance, part) ?? 1) < (valueOf(closest.distance, part) ?? 1) ? next : closest,
  ).pair;
}

const measured = (pairs: readonly ComparedAthletes[], thresholds: Thresholds): MeasuredPair[] =>
  pairs.map((pair) => ({ pair, distance: planDistance(...pair.plans, thresholds) }));

function varietyRule(
  words: Pick<PopulationRule, "id" | "because" | "statement">,
  farPairs: FarPairs,
): PopulationRule {
  const judge = (
    far: readonly MeasuredPair[],
    near: readonly MeasuredPair[],
    thresholds: Thresholds,
  ) => {
    if (far.length === 0) return notMeasurable(`pairs of ${FAR_PAIRS[farPairs]}`);
    if (near.length === 0) return notMeasurable("pairs of almost identical athletes");
    const { farOverNear, leastTrainingChange } = thresholds.relations;
    const parts = DISTANCE_PARTS.flatMap((part): PartDistance[] => {
      const [farApart, nearApart] = [averageOf(far, part), averageOf(near, part)];
      return farApart === null || nearApart === null
        ? []
        : [{ part, far: farApart, near: nearApart < ROUNDING_NOISE ? 0 : nearApart }];
    });
    const training = parts.filter(({ part }) => TRAINING_PARTS.some((each) => each === part));
    const tooClose = (
      part: DistancePart,
      measured: number,
      { value, unit, source }: Threshold,
      problem: string,
    ): PopulationViolation[] => {
      if (measured >= value) return [];
      const { athletes, inputs } = closestIn(far, part);
      return [
        { part, athletes, inputs, problem, measured, expected: { atLeast: value }, unit, source },
      ];
    };
    const violations = training.flatMap(({ part, far: farApart, near: nearApart }) => {
      const same = tooClose(
        part,
        farApart,
        leastTrainingChange,
        `the plans of different athletes are almost the same in ${part}`,
      );
      return same.length > 0 || nearApart === 0
        ? same
        : tooClose(
            part,
            farApart / nearApart,
            farOverNear,
            `the plans of different athletes are too much alike in ${part}`,
          );
    });
    const withoutRatio = training.filter((each) => each.near === 0).map(({ part }) => part);
    const measures = parts.flatMap(({ part, far: farApart, near: nearApart }) => [
      [`${part}: very different`, farApart] as const,
      [`${part}: almost the same`, nearApart] as const,
      ...(nearApart === 0 ? [] : [[`${part}: ratio`, farApart / nearApart] as const]),
    ]);
    return judgedRelation(
      violations,
      Object.fromEntries(measures),
      withoutRatio.length === 0
        ? null
        : `a difference between the plans of almost identical athletes in ${withoutRatio.join(", ")}`,
    );
  };
  return {
    ...words,
    blocks: false,
    farPairs,
    run: (population, thresholds) =>
      judge(
        measured(population[farPairs], thresholds),
        measured(population.almostTheSame, thresholds),
        thresholds,
      ),
    runOnEachFarPair: (population, thresholds) => {
      const near = measured(population.almostTheSame, thresholds);
      return measured(population[farPairs], thresholds).map((pair) =>
        judge([pair], near, thresholds),
      );
    },
  };
}

export const plansFollowTheAthlete = varietyRule(
  {
    id: "plans-follow-the-athlete",
    because: `Measured: no trusted plans show how large the ratio should be. A pass proves only that weekly hours, goal and usual riding together move the plan more than one small step does. A planner that ignores one of the three, or both goal and usual riding, can still pass. ${HOW_TO_READ_A_PASS}`,
    statement:
      "Plans of very different athletes are much further apart than plans of almost identical athletes.",
  },
  "veryDifferent",
);

export const plansFollowGoalAndRiding = varietyRule(
  {
    id: "plans-follow-goal-and-riding",
    because: `Measured: no trusted plans show how large the ratio should be. A pass proves only that goal and usual riding together move the plan more than one small step does, while the weekly hours stay the same. A planner that ignores the weekly hours, or that gives every focus the same plan, can still pass. ${HOW_TO_READ_A_PASS}`,
    statement:
      "Plans of athletes with the same weekly hours, but another goal and another way of riding, are much further apart than plans of almost identical athletes.",
  },
  "sameHours",
);
