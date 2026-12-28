import { describe, expect, it } from "vitest";
import type { PlanSession } from "../../../src/plan-scorecard/plan.js";
import { copiedOnto, inSessions, isKeySession, isTest, planned } from "../faults/fault.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { NO_STEPS, resultOf } from "./run-check.js";

const isHard = (session: PlanSession) =>
  isKeySession(session) || isTest(session) || session.name.startsWith("4 x");

const withoutSteps = (weeks: readonly number[], { plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: inSessions(
    weeks,
    (session) => (isHard(session) ? { ...session, steps: null, statedEffort: "hard" } : session),
    plan,
  ),
  athlete,
});

describe("a plan with steps for its first weeks only", () => {
  it("is not called a copy, and does not pass", () => {
    const written = withoutSteps([4, 5, 6, 7, 8, 9, 10, 11, 12], TWELVE_WEEK_EXAMPLE);
    expect(resultOf("weeks-not-copied", written)).toBe(NO_STEPS);
  });
});

describe("a block of copies whose steps are missing", () => {
  const copies = planned(copiedOnto(5, [6, 7]));

  it("does not hide that the block does not grow", () => {
    expect(resultOf("key-sessions-progress", copies)).toBe("fail 7");
    expect(resultOf("key-sessions-progress", withoutSteps([5, 6, 7], copies))).toBe(NO_STEPS);
  });
});
