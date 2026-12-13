import type { ChatPlan } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { dateKeyOf, weekOf, type ChatWeek } from "../src/coach-chat/rows";

const MONDAY = 1;

function planFrom(start: string, weeks: number): ChatPlan {
  return {
    calendarConnected: true,
    changesPaused: null,
    creation: null,
    active: { name: "Spring build", start, weeks } as NonNullable<ChatPlan["active"]>,
    pending: [],
    decided: [],
  };
}

const label = ({ start, end, plan }: ChatWeek): string =>
  typeof plan === "string" ? `${plan} ${start}-${end}` : `week ${plan.week} ${start}-${end}`;

describe("the week rows of the Chat", () => {
  it("reads a saved local day as a date key", () => {
    expect(dateKeyOf("1998-03-02")).toBe(19980302);
  });

  it("counts Training Weeks from the Plan's start day and names what lies before and after it", () => {
    const plan = planFrom("1998-03-04", 2);
    expect(
      [19980302, 19980304, 19980311, 19980318].map((day) => label(weekOf(day, plan, MONDAY))),
    ).toEqual([
      "before 19980302-19980303",
      "week 1 19980304-19980310",
      "week 2 19980311-19980317",
      "none 19980318-19980322",
    ]);
  });

  it("keeps a Training Week whole across the calendar's week boundary", () => {
    expect(weekOf(19980309, planFrom("1998-03-04", 4), MONDAY)).toEqual({
      start: 19980304,
      end: 19980310,
      plan: { week: 1, name: "Spring build" },
    });
  });

  it("uses calendar weeks with no Plan, and says when the Plan could not be read", () => {
    const none = planFrom("1998-03-04", 2);
    expect(label(weekOf(19980304, { ...none, active: null }, MONDAY))).toBe(
      "none 19980302-19980308",
    );
    expect(label(weekOf(19980304, null, MONDAY))).toBe("unread 19980302-19980308");
  });
});
