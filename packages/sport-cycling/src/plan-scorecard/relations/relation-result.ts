import { notMeasurable, violationText } from "../outcome.js";
import type { CheckResult, Measures, Violation } from "../result.js";

export interface InputChange {
  readonly input: string;
  readonly from: string;
  readonly to: string;
}

export interface PairViolation extends Violation {
  readonly athlete: string;
  readonly change: InputChange;
}

export type RelationResult<Found> =
  | Exclude<CheckResult, { readonly result: "fail" }>
  | {
      readonly result: "fail";
      readonly measures: Measures;
      readonly violations: readonly [Found, ...Found[]];
    };

export type PairResult = RelationResult<PairViolation>;

export function judgedRelation<Found>(
  violations: readonly Found[],
  measures: Measures,
  missing: string | null = null,
): RelationResult<Found> {
  const [first, ...rest] = violations;
  if (first !== undefined) return { result: "fail", measures, violations: [first, ...rest] };
  return missing === null ? { result: "pass", measures } : notMeasurable(missing);
}

export function pairViolationText(violation: PairViolation): string {
  const { athlete, change } = violation;
  return `${athlete}, ${change.input} from ${change.from} to ${change.to}. ${violationText(violation)}`;
}
