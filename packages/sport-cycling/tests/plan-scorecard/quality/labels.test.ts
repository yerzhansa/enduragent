import { describe, expect, it } from "vitest";
import { inWeeks, planned } from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import { easyRide, eventRide, SUNDAY, TUESDAY, writtenPlan } from "../plans/written-plan.js";
import { resultOf, RIDER } from "./run-check.js";

const called = (phase: string, weeks: readonly number[], plan = PROVING_PLAN.plan) =>
  inWeeks(weeks, (week) => ({ ...week, claimedPhase: phase }), plan);

describe("a label without a rule", () => {
  it("is named", () => {
    expect(resultOf("labels-match-content", planned(called("race-prep", [9, 10])))).toBe(
      'missing: what a week of the phase "race-prep" holds',
    );
  });

  it("is named next to another one", () => {
    const plan = called("base-building", [1, 2], called("race-prep", [9]));
    expect(resultOf("labels-match-content", planned(plan))).toBe(
      'missing: what a week of the phase "base-building" holds, and what a week of the phase "race-prep" holds',
    );
  });

  it("does not hide a wrong label that has one", () => {
    const wrong = inWeeks([6], (week) => ({ ...week, claimedEasier: true }));
    expect(resultOf("labels-match-content", planned(called("race-prep", [9, 10], wrong)))).toBe(
      "fail 6",
    );
  });
});

describe("a taper week with nothing but the event", () => {
  it("cannot be compared, and is no week of only group rides", () => {
    const plan = writtenPlan("Event", [
      { rides: [eventRide(SUNDAY, "Event", 90)], phase: "taper" },
    ]);
    const athlete = { ...RIDER, goal: { kind: "event", date: "1999-01-10" } } as const;
    expect(resultOf("labels-match-content", { plan, athlete })).toBe(
      "missing: a loading week before week 1, which the plan calls taper",
    );
  });
});

describe("a phase that the plan calls recovery", () => {
  it("has to be as light as a week that the plan calls easier", () => {
    const weekTwoAt = (minutes: number) =>
      resultOf("labels-match-content", {
        plan: writtenPlan("Label", [
          { rides: [easyRide(TUESDAY, 200)] },
          { rides: [easyRide(TUESDAY, minutes)], phase: "recovery" },
        ]),
        athlete: RIDER,
      });
    expect(weekTwoAt(160)).toBe("fail 2");
    expect(weekTwoAt(130)).toBe("pass");
  });
});
