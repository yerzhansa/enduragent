import type { DistancePart } from "../distance/plan-distance.js";
import { measureText, sourceText } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { RelationResult } from "../relations/relation-result.js";
import type { Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";

export interface ComparedAthletes {
  readonly athletes: readonly [string, string];
  readonly inputs: readonly string[];
  readonly plans: readonly [ScorecardPlan, ScorecardPlan];
}

export interface Population {
  readonly veryDifferent: readonly ComparedAthletes[];
  readonly almostTheSame: readonly ComparedAthletes[];
}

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
  readonly run: (
    population: Population,
    thresholds: Thresholds,
  ) => RelationResult<PopulationViolation>;
}

export function populationViolationText(violation: PopulationViolation): string {
  const { athletes, inputs, problem, measured, expected, unit, source } = violation;
  return `${athletes.join(" and ")}, who differ in ${inputs.join(", ")}: ${problem}; ${measureText(measured, expected, unit)} (${sourceText(source)}).`;
}
