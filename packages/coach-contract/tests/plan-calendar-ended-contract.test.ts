import { describe, expect, it } from "vitest";
import { PlanCalendarEndedPlanSchema } from "../src/index.js";

const kept = {
  planWorkoutId: "0".repeat(25) + "1",
  dateKey: 19980907,
  name: "My own long ride",
  durationS: 5_400,
};

describe("the ended Plan on the Calendar read", () => {
  it.each([
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [12, 3],
  ])("carries %i removed and %i kept as whole counts", (removed, keptCount) => {
    expect(
      PlanCalendarEndedPlanSchema.parse({ summary: { removed, kept: keptCount }, kept: [kept] }),
    ).toEqual({ summary: { removed, kept: keptCount }, kept: [kept] });
  });

  it("has no counts while the cleanup has not finished", () => {
    expect(PlanCalendarEndedPlanSchema.parse({ summary: null, kept: [] })).toEqual({
      summary: null,
      kept: [],
    });
  });

  it.each([
    { removed: -1, kept: 0 },
    { removed: 0, kept: -1 },
    { removed: 1.5, kept: 0 },
    { removed: 1_001, kept: 0 },
    { removed: 0 },
    { removed: 0, kept: 0, left: 0 },
  ])("refuses the counts %o", (summary) => {
    expect(PlanCalendarEndedPlanSchema.safeParse({ summary, kept: [] }).success).toBe(false);
  });

  it("refuses a kept workout without a name", () => {
    expect(
      PlanCalendarEndedPlanSchema.safeParse({ summary: null, kept: [{ ...kept, name: "" }] })
        .success,
    ).toBe(false);
  });
});
