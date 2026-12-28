import { describe, expect, it } from "vitest";
import type { PlanSession, PlanWeek } from "../../src/plan-scorecard/plan.js";
import { PLAN_A, PLAN_A_HOURS } from "./plans/plan-a.js";
import { PLAN_B, PLAN_B_HOURS } from "./plans/plan-b.js";
import { PLAN_C } from "./plans/plan-c.js";
import {
  TWELVE_WEEK_EXAMPLE,
  TWELVE_WEEK_HARD_MINUTES,
  TWELVE_WEEK_HOURS,
} from "./plans/twelve-week-example.js";
import type { WrittenPlan } from "./plans/written-plan.js";

function trainingHours(week: PlanWeek): number {
  const minutes = week.sessions
    .filter((session) => session.role !== "event")
    .reduce((sum, session) => sum + session.minutes, 0);
  return minutes / 60;
}

const hours = ({ plan }: WrittenPlan) => plan.weeks.map(trainingHours);

function intervals(session: PlanSession | undefined): number[] {
  return (session?.steps ?? []).flatMap(({ minutes, target }) => {
    const top =
      target.kind === "steady" ? target.percent : target.kind === "range" ? target.high : 0;
    return top > 75 || target.kind === "all-out" ? [minutes] : [];
  });
}

const onTuesday = ({ plan }: WrittenPlan) => plan.weeks.map((week) => intervals(week.sessions[0]));

const times = (count: number, minutes: number) => Array.from({ length: count }, () => minutes);

describe("the hand-written plans keep what their author stated", () => {
  it.each([
    ["Plan A", PLAN_A, PLAN_A_HOURS],
    ["Plan B", PLAN_B, PLAN_B_HOURS],
    ["the 12-week example", TWELVE_WEEK_EXAMPLE, TWELVE_WEEK_HOURS],
  ] as const)("%s has the stated hours in every week", (_name, written, stated) => {
    expect(hours(written).map((value) => Number(value.toFixed(4)))).toEqual(stated);
  });

  it("Plan A rides 4, 5 and 6 x 5 min, then the same again with more power", () => {
    const tuesdays = onTuesday(PLAN_A);
    expect(tuesdays.slice(0, 3)).toEqual([times(4, 5), times(5, 5), times(6, 5)]);
    expect(tuesdays.slice(4, 7)).toEqual(tuesdays.slice(0, 3));
    const power = PLAN_A.plan.weeks.map((week) => {
      const target = week.sessions[0].steps?.at(1)?.target;
      return target?.kind === "steady" ? target.percent : 0;
    });
    expect(power[4]).toBeGreaterThan(power[0]);
  });

  it("Plan B rides the stated sweet spot sessions", () => {
    expect(onTuesday(PLAN_B).slice(0, 6)).toEqual([
      times(2, 12),
      times(2, 15),
      times(3, 12),
      times(3, 14),
      times(3, 16),
      times(2, 25),
    ]);
  });

  it("Plan C is one week, 12 times", () => {
    const content = PLAN_C.plan.weeks.map((week) =>
      week.sessions.map(({ name, minutes, steps }) => ({ name, minutes, steps })),
    );
    expect(content).toHaveLength(12);
    for (const week of content) expect(week).toEqual(content[0]);
  });

  it("the 12-week example has the stated hard minutes in every week", () => {
    const hardMinutes = TWELVE_WEEK_EXAMPLE.plan.weeks.map((week) =>
      week.sessions.flatMap(intervals).reduce((sum, minutes) => sum + minutes, 0),
    );
    expect(hardMinutes).toEqual(TWELVE_WEEK_HARD_MINUTES);
  });
});
