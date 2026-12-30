import { describe, expect, it } from "vitest";
import { PlanCalendarPlanSchema } from "../src/index.js";

const PLAN = {
  planId: "0".repeat(25) + "1",
  version: 1,
  name: "Synthetic base",
  startDateKey: 19980105,
  targetDateKey: null,
  totalWeeks: 4,
  currentWeek: 1,
  phase: null,
  sendsFromDateKey: 19980105,
  weeks: [],
  workouts: [],
  lifeHappened: null,
  keepingEasy: null,
  wasPlanned: [],
};

describe("the ride days on the Calendar read", () => {
  it("takes an answer of an older coach, without the field, as fixed ride days", () => {
    expect(PlanCalendarPlanSchema.parse(PLAN)).toEqual({ ...PLAN, mode: "fixed" });
  });

  it.each(["fixed", "flexible"] as const)("carries %s ride days", (mode) => {
    expect(PlanCalendarPlanSchema.parse({ ...PLAN, mode }).mode).toBe(mode);
  });

  it("refuses a kind of ride days that it does not know", () => {
    expect(PlanCalendarPlanSchema.safeParse({ ...PLAN, mode: "sometimes" }).success).toBe(false);
  });
});
