import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { weeksIn } from "../check-outcome.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import {
  easyRide,
  eventRide,
  SATURDAY,
  SUNDAY,
  TUESDAY,
  writtenPlan,
} from "../plans/written-plan.js";

function failedFor(
  minutes: readonly number[],
  eventType: AthleteCard["eventType"],
): Record<string, (number | null)[]> {
  const taperFrom = minutes.findIndex((each) => each < minutes[0]);
  const plan = writtenPlan(
    "Taper",
    minutes.map((each, index) => ({
      rides: [
        easyRide(TUESDAY, each),
        easyRide(SATURDAY, each * 2),
        ...(index === minutes.length - 1 ? [eventRide(SUNDAY, "Synthetic Event", 300)] : []),
      ],
      ...(index >= taperFrom ? { phase: "taper" } : {}),
    })),
  );
  const date = plan.weeks.at(-1)?.end ?? "";
  const athlete = { ...PROVING_PLAN.athlete, eventType, goal: { kind: "event", date } } as const;
  const ids = ["taper-cut", "taper-length", "load-rises", "labels-match-content"];
  return Object.fromEntries(
    QUALITY_CHECKS.filter(({ id }) => ids.includes(id)).flatMap((check) => {
      const weeks = weeksIn(check.run(plan, athlete, PROVISIONAL_THRESHOLDS));
      return weeks.length === 0 ? [] : [[check.id, weeks]];
    }),
  );
}

describe("tapers with more than one step", () => {
  it.each([
    ["100, 75 and 55 minutes for an ultra", [100, 100, 75, 55], "ultra"],
    ["three steps for an ultra", [100, 100, 85, 73, 60], "ultra"],
    ["one step in two equal weeks for an ultra", [100, 100, 75, 75, 50], "ultra"],
    ["75 and 55 minutes for a century", [100, 100, 75, 55], "century"],
    ["one step for a criterium", [100, 100, 60], "criterium"],
  ] as const)("accepts %s", (_name, minutes, eventType) => {
    expect(failedFor(minutes, eventType)).toEqual({});
  });

  it("calls four light weeks before a century too long, and nothing else", () => {
    expect(failedFor([100, 100, 100, 60, 55, 50, 45], "century")).toEqual({ "taper-length": [4] });
  });

  it("calls four light weeks before an ultra too long, also when two of them are equal", () => {
    expect(failedFor([100, 100, 100, 60, 60, 55, 50], "ultra")).toMatchObject({
      "taper-length": [4],
    });
  });
});
