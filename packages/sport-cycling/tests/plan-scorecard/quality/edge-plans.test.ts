import { describe, expect, it } from "vitest";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import {
  PROVISIONAL_THRESHOLDS,
  type Thresholds,
} from "../../../src/plan-scorecard/thresholds/index.js";
import { weeksIn } from "../check-outcome.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { EDGES, type Edge } from "./edge-plans.js";

function isCaught(edge: Edge, { plan, athlete }: WrittenPlan, thresholds: Thresholds): boolean {
  const check = QUALITY_CHECKS.find(({ id }) => id === edge.checkId);
  if (check === undefined) throw new Error(`No quality check is called ${edge.checkId}.`);
  const outcome = check.run(plan, athlete, thresholds);
  return edge.outsideIsUnknown === true
    ? outcome.result === "not-measurable"
    : weeksIn(outcome).includes(edge.week);
}

function withValue({ threshold }: Edge, value: number): Thresholds {
  const { quality } = PROVISIONAL_THRESHOLDS;
  return {
    ...PROVISIONAL_THRESHOLDS,
    quality: { ...quality, [threshold]: { ...quality[threshold], value } },
  };
}

describe("one plan on each side of every quality threshold", () => {
  it.each(EDGES)("$threshold, read by $checkId", (edge) => {
    expect(isCaught(edge, edge.inside, PROVISIONAL_THRESHOLDS)).toBe(false);
    expect(isCaught(edge, edge.outside, PROVISIONAL_THRESHOLDS)).toBe(true);
  });

  it.each(EDGES)("$threshold is the number that divides the two plans", (edge) => {
    const { value } = PROVISIONAL_THRESHOLDS.quality[edge.threshold];
    const nearby = [value * 0.9, value * 1.1, value - 1, value + 1, value * 2].map((other) =>
      withValue(edge, other),
    );
    const treatsBothAlike = (thresholds: Thresholds) =>
      isCaught(edge, edge.inside, thresholds) === isCaught(edge, edge.outside, thresholds);
    expect(nearby.some(treatsBothAlike)).toBe(true);
  });

  it("leaves no threshold without a pair of plans", () => {
    expect(EDGES.map(({ threshold }) => threshold).sort()).toEqual(
      Object.keys(PROVISIONAL_THRESHOLDS.quality).sort(),
    );
  });
});
