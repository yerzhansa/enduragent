import type {
  FeasibilityCheck,
  FeasibilityNeed,
  FeasibilityResult,
  UncheckedTarget,
} from "./feasibility.js";

type FeasibilityAnswer = (FeasibilityResult | { readonly message: string }) & {
  readonly notChecked?: string;
};

const NEEDS: Record<FeasibilityNeed, string> = {
  currentFtp: "the current FTP in watts (currentFtp)",
  currentWeightKg: "the current weight in kg (currentWeightKg)",
};

function describeUnchecked(unchecked: readonly UncheckedTarget[]): string {
  return unchecked
    .map(({ target, missing }) => {
      const needs = missing.map((need) => NEEDS[need]).join(" and ");
      return `The goal of ${target} was not checked. Missing: ${needs}.`;
    })
    .join(" ");
}

export function feasibilityAnswer(check: FeasibilityCheck): FeasibilityAnswer {
  switch (check.status) {
    case "no-goal":
      return {
        message:
          "The goal was not checked. Missing: the goal, in watts (targetFtp) or in W/kg (targetWkg).",
      };
    case "not-checked":
      return { message: describeUnchecked(check.unchecked) };
    case "achievable":
      if (check.unchecked.length === 0) {
        return { message: "Goal appears achievable within one plan cycle." };
      }
      return {
        message: `The goal of ${check.target} appears achievable within one plan cycle.`,
        notChecked: describeUnchecked(check.unchecked),
      };
    case "gap":
      if (check.unchecked.length === 0) return check.result;
      return { ...check.result, notChecked: describeUnchecked(check.unchecked) };
  }
}
