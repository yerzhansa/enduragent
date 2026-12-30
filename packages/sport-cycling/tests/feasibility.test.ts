import { describe, it, expect } from "vitest";
import { assessGoalFeasibility, type FeasibilityInput } from "../src/feasibility.js";

function gapOf(input: FeasibilityInput) {
  const check = assessGoalFeasibility(input);
  if (check.status !== "gap") throw new Error(`expected a gap, got ${check.status}`);
  return check.result;
}

describe("assessGoalFeasibility", () => {
  it("is achievable when target is below current FTP", () => {
    const result = assessGoalFeasibility({
      currentFtp: 250,
      targetFtp: 240,
      experienceLevel: "intermediate",
    });
    expect(result).toEqual({ status: "achievable", target: "240W", unchecked: [] });
  });

  it("is achievable when gap is within expected gain: 12%, below the 20% of an intermediate", () => {
    const result = assessGoalFeasibility({
      currentFtp: 250,
      targetFtp: 280,
      experienceLevel: "intermediate",
    });
    expect(result).toEqual({ status: "achievable", target: "280W", unchecked: [] });
  });

  it("returns warning for a moderately ambitious FTP target, 40% up", () => {
    const result = gapOf({
      currentFtp: 200,
      targetFtp: 280,
      experienceLevel: "intermediate",
    });
    expect(result.severity).toBe("warning");
    expect(result.gapPercentage).toBe(40);
    expect(result.estimatedCycles).toBeGreaterThan(1);
    expect(result.realisticMilestone).toContain("W");
  });

  it("returns ambitious for a very large FTP gap, 75% up", () => {
    const result = gapOf({
      currentFtp: 200,
      targetFtp: 350,
      experienceLevel: "intermediate",
    });
    expect(result.severity).toBe("ambitious");
  });

  it("assesses W/kg targets: from 3.33 to 5.5 is 65%, above the 50% of an intermediate", () => {
    const result = gapOf({
      currentFtp: 250,
      targetWkg: 5.5,
      currentWeightKg: 75,
      experienceLevel: "intermediate",
    });
    expect(result.severity).toBe("ambitious");
    expect(result.realisticMilestone).toContain("W/kg");
  });

  it("elite athletes have tighter thresholds: 14% is a warning only for them", () => {
    const result = gapOf({
      currentFtp: 350,
      targetFtp: 400,
      experienceLevel: "elite",
    });
    expect(result.severity).toBe("warning");
  });

  it("checks nothing without a target", () => {
    const result = assessGoalFeasibility({
      currentFtp: 250,
      experienceLevel: "intermediate",
    });
    expect(result).toEqual({ status: "no-goal" });
  });

  it("checks nothing in W/kg without a weight, and nothing at all without an FTP", () => {
    expect(
      assessGoalFeasibility({ currentFtp: 250, targetWkg: 5, experienceLevel: "intermediate" }),
    ).toEqual({
      status: "not-checked",
      unchecked: [{ target: "5 W/kg", missing: ["currentWeightKg"] }],
    });
    expect(
      assessGoalFeasibility({ targetFtp: 280, targetWkg: 5, experienceLevel: "intermediate" }),
    ).toEqual({
      status: "not-checked",
      unchecked: [
        { target: "280W", missing: ["currentFtp"] },
        { target: "5 W/kg", missing: ["currentFtp", "currentWeightKg"] },
      ],
    });
  });

  it("checks both targets and reports the larger gap, also when both round to the same percentage", () => {
    const athlete = { currentFtp: 200, currentWeightKg: 80, experienceLevel: "beginner" } as const;

    expect(gapOf({ ...athlete, targetFtp: 300, targetWkg: 3.76 }).coachMessage).toContain(
      "3.76 W/kg",
    );
    expect(gapOf({ ...athlete, targetFtp: 301, targetWkg: 3.76 }).coachMessage).toContain("301W");
  });
});
