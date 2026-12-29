import { describe, expect, it } from "vitest";
import type { PlanSession } from "../../../src/plan-scorecard/plan.js";
import { inSessions, inWeeks, isLongRide, planned, withRide } from "../faults/fault.js";
import { ftpTest, PROVING_PLAN } from "../faults/proving-plan.js";
import { SUNDAY, TUESDAY } from "../plans/written-plan.js";
import { resultOf } from "./run-check.js";

const withASecondDay = (week: number) =>
  planned(inWeeks([week], (each) => withRide(each, ftpTest(TUESDAY))));

describe("fitness tests that come close together", () => {
  it("are one test when they are in one week", () => {
    expect(resultOf("tests-often-enough", PROVING_PLAN)).toBe("pass");
    expect(resultOf("tests-often-enough", withASecondDay(4))).toBe("pass");
    expect(resultOf("tests-often-enough", withASecondDay(8))).toBe("pass");
  });

  it("are too close from one week to the next, or two weeks later", () => {
    expect(resultOf("tests-often-enough", withASecondDay(5))).toBe("fail 5 8");
    expect(resultOf("tests-often-enough", withASecondDay(6))).toBe("fail 6 8");
    expect(resultOf("tests-often-enough", withASecondDay(9))).toBe("fail 9");
  });
});

describe("a ride with the steps of a fitness test", () => {
  it("is a test, whatever the plan calls it", () => {
    const { plan, athlete } = withASecondDay(5);
    const isAdded = ({ claimedPurpose }: PlanSession) => claimedPurpose === "A ride for this test";
    const called = inSessions(
      [5],
      (session) =>
        isAdded(session) ? { ...session, role: "training", name: "Hard ride" } : session,
      plan,
    );
    expect(resultOf("tests-often-enough", { plan: called, athlete })).toBe("fail 5 8");
  });
});

describe("a longest ride", () => {
  it("is never the fitness test", () => {
    const longTest = { ...ftpTest(SUNDAY), minutes: 400 };
    const plan = planned(inWeeks([4], (week) => withRide(week, longTest, isLongRide)));
    expect(resultOf("long-ride-jump", plan)).toBe("pass");
  });
});
