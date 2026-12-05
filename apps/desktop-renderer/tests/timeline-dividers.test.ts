import { describe, expect, it } from "vitest";
import {
  dateKeyOfLocalDay,
  timelineWeek,
  withTimelineDividers,
  type RunningPlan,
  type TimelineRow,
} from "../src/chat/timeline-dividers";

const MONDAY = 1;

function labels(rows: readonly TimelineRow<readonly [string, number | null]>[]): readonly string[] {
  return rows.map((entry) => {
    if (entry.kind === "row") return entry.row[0];
    const { divider } = entry;
    if (divider.kind === "day") return `day ${divider.dateKey}`;
    const { week } = divider;
    const range = `${week.startDateKey}-${week.endDateKey}`;
    return week.kind === "training"
      ? `week ${week.week} ${range} ${week.planName}`
      : `${week.kind} ${range}`;
  });
}

function divide(
  rows: readonly (readonly [string, number | null])[],
  plan: RunningPlan | null,
): readonly string[] {
  return labels(withTimelineDividers({ rows, dateKeyOf: (row) => row[1], plan, firstDay: MONDAY }));
}

describe("timeline dividers", () => {
  it("reads a saved local day as a date key and refuses anything else", () => {
    expect(dateKeyOfLocalDay("1998-03-02")).toBe(19980302);
    expect(dateKeyOfLocalDay("1998-3-2")).toBeNull();
  });

  it("puts a week divider and a day divider above the first row of each new day", () => {
    expect(
      divide(
        [
          ["a", 19980302],
          ["b", 19980302],
          ["untimed", null],
          ["c", 19980304],
          ["d", 19980309],
        ],
        null,
      ),
    ).toEqual([
      "no-plan 19980302-19980308",
      "day 19980302",
      "a",
      "b",
      "untimed",
      "day 19980304",
      "c",
      "no-plan 19980309-19980315",
      "day 19980309",
      "d",
    ]);
  });

  it("counts Training Weeks from the Plan's start day and names what lies before and after it", () => {
    const plan = { name: "Spring build", startDateKey: 19980304, totalWeeks: 2 };
    expect(
      divide(
        [
          ["before", 19980302],
          ["first", 19980304],
          ["second", 19980311],
          ["after", 19980318],
        ],
        plan,
      ),
    ).toEqual([
      "before-plan 19980302-19980303",
      "day 19980302",
      "before",
      "week 1 19980304-19980310 Spring build",
      "day 19980304",
      "first",
      "week 2 19980311-19980317 Spring build",
      "day 19980311",
      "second",
      "no-plan 19980318-19980322",
      "day 19980318",
      "after",
    ]);
  });

  it("keeps a Training Week whole across the region's week boundary", () => {
    const plan = { name: "Spring build", startDateKey: 19980304, totalWeeks: 4 };
    expect(timelineWeek(19980309, plan, MONDAY)).toEqual({
      kind: "training",
      week: 1,
      startDateKey: 19980304,
      endDateKey: 19980310,
      planName: "Spring build",
    });
  });

  it("gives every divider a unique key even when a day repeats out of order", () => {
    const rows = withTimelineDividers({
      rows: [
        ["a", 19980302],
        ["b", 19980303],
        ["c", 19980302],
      ] as const,
      dateKeyOf: (row) => row[1],
      plan: null,
      firstDay: MONDAY,
    });
    const keys = rows.flatMap((entry) => (entry.kind === "divider" ? [entry.divider.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
