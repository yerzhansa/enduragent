import type { CheckResult, Measures } from "../result.js";

export function withMeasures(outcome: CheckResult, more: Measures): CheckResult {
  return outcome.result === "pass" || outcome.result === "fail"
    ? { ...outcome, measures: { ...outcome.measures, ...more } }
    : outcome;
}
