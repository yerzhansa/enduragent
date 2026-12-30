import type { DistancePart } from "../distance/plan-distance.js";
import type { AthletePlan } from "../distance/structure-apart.js";
import { measuredText, sourceText } from "../outcome.js";
import type { RelationResult } from "../relations/relation-result.js";
import type { Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";

export interface ComparedAthletes {
  readonly athletes: readonly [string, string];
  readonly inputs: readonly string[];
  readonly plans: readonly [AthletePlan, AthletePlan];
}

export interface Population {
  readonly veryDifferent: readonly ComparedAthletes[];
  readonly sameHours: readonly ComparedAthletes[];
  readonly almostTheSame: readonly ComparedAthletes[];
}

export type FarPairs = Exclude<keyof Population, "almostTheSame">;

export interface PopulationViolation extends Omit<Violation, "place"> {
  readonly part: DistancePart;
  readonly athletes: readonly [string, string];
  readonly inputs: readonly string[];
}

export interface PopulationRule {
  readonly id: string;
  readonly blocks: false;
  readonly because: string;
  readonly statement: string;
  readonly farPairs: FarPairs;
  readonly run: (
    population: Population,
    thresholds: Thresholds,
  ) => RelationResult<PopulationViolation>;
  readonly runOnEachFarPair: (
    population: Population,
    thresholds: Thresholds,
  ) => readonly RelationResult<PopulationViolation>[];
}

export function populationViolationText(violation: PopulationViolation): string {
  const { athletes, inputs, problem, source } = violation;
  return `${athletes.join(" and ")}, who differ in ${inputs.join(", ")}: ${problem}; ${measuredText(violation)} (${sourceText(source)}).`;
}
