import { describe, expect, it, vi } from "vitest";
import type {
  ListTimelineDaysRpcParams,
  ListTimelineDaysRpcResult,
} from "@enduragent/coach-contract";
import {
  createJumpToDateController,
  jumpToDateMonth,
  type JumpToDateView,
} from "../src/chat/jump-to-date";

function read(month: string, days: string[] = []): ListTimelineDaysRpcResult {
  return { schemaVersion: 1, month, days, firstDay: "1998-11-20", today: "1998-12-10" };
}

describe("jump to a date month", () => {
  it("marks days with entries and disables days before the first entry and after today", () => {
    const grid = jumpToDateMonth(read("1998-12", ["1998-12-01", "1998-12-03", "1998-12-10"]), 1);
    expect(grid.leadingDays).toBe(1);
    expect(grid.days).toHaveLength(31);
    expect(grid.days.filter((day) => day.marked).map((day) => day.day)).toEqual([1, 3, 10]);
    expect(grid.days.filter((day) => day.disabled).map((day) => day.day)).toEqual(
      Array.from({ length: 21 }, (_, offset) => offset + 11),
    );
    expect(grid).toMatchObject({ previousMonth: "1998-11", nextMonth: null, today: "1998-12-10" });

    const november = jumpToDateMonth(read("1998-11", ["1998-11-20"]), 7);
    expect(november.leadingDays).toBe(0);
    expect(november.days.filter((day) => !day.disabled).map((day) => day.day)).toEqual(
      Array.from({ length: 11 }, (_, offset) => offset + 20),
    );
    expect(november).toMatchObject({ previousMonth: null, nextMonth: "1998-12" });
  });

  it("crosses the year end and disables every day of an empty conversation", () => {
    const january = jumpToDateMonth(
      { schemaVersion: 1, month: "1999-01", days: [], firstDay: "1998-06-01", today: "1999-03-02" },
      1,
    );
    expect(january).toMatchObject({ previousMonth: "1998-12", nextMonth: "1999-02" });
    const empty = jumpToDateMonth(
      { schemaVersion: 1, month: "1999-03", days: [], firstDay: null, today: "1999-03-02" },
      1,
    );
    expect(empty.days.every((day) => day.disabled)).toBe(true);
    expect(empty).toMatchObject({ previousMonth: null, nextMonth: null });
  });
});

describe("jump to a date controller", () => {
  function harness(
    listDays: (request: ListTimelineDaysRpcParams) => Promise<ListTimelineDaysRpcResult>,
  ) {
    const views: JumpToDateView[] = [];
    const jumps: string[] = [];
    const controller = createJumpToDateController({
      listDays,
      jump: (day) => jumps.push(day),
      publish: (view) => views.push(view),
      currentMonth: () => "1998-11",
      firstDayOfWeek: () => 1,
    });
    return { controller, views, jumps, last: () => views.at(-1) };
  }

  it("opens on the athlete's current month, jumps to a picked day and reopens on it", async () => {
    const listDays = vi.fn(async ({ month }: ListTimelineDaysRpcParams) =>
      read(month, [`${month}-01`]),
    );
    const { controller, jumps, last } = harness(listDays);
    controller.open();
    await vi.waitFor(() => expect(last()).toMatchObject({ status: "ready", month: "1998-12" }));
    expect(listDays.mock.calls.map(([request]) => request.month)).toEqual(["1998-11", "1998-12"]);

    controller.showMonth("1998-11");
    await vi.waitFor(() => expect(last()).toMatchObject({ status: "ready", month: "1998-11" }));
    controller.pick("1998-11-24");
    expect(last()).toEqual({ open: false });
    expect(jumps).toEqual(["1998-11-24"]);

    controller.open();
    await vi.waitFor(() =>
      expect(last()).toMatchObject({ status: "ready", month: "1998-11", selected: "1998-11-24" }),
    );
  });

  it("shows a failure and drops a late month after closing", async () => {
    const { controller, last } = harness(async () => {
      throw new Error("daemon unavailable");
    });
    controller.open();
    await vi.waitFor(() => expect(last()).toMatchObject({ status: "failed", month: "1998-11" }));

    let release: (value: ListTimelineDaysRpcResult) => void = () => {};
    const late = harness(
      () =>
        new Promise<ListTimelineDaysRpcResult>((resolve) => {
          release = resolve;
        }),
    );
    late.controller.open();
    late.controller.close();
    release(read("1998-11"));
    await Promise.resolve();
    expect(late.last()).toEqual({ open: false });
  });
});
