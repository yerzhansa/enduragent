import type { PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import {
  createCalendarController,
  type CalendarReadRequest,
  type CalendarViewState,
} from "../src/calendar/controller";
import type { PlanCalendarRead } from "../src/calendar/grid";
import { calendarRead } from "./calendar-fixture";

const TODAY = 19980114;

function harness() {
  const states: CalendarViewState[] = [];
  const requests: CalendarReadRequest[] = [];
  const replies: {
    resolve: (value: PlanCalendarRpcResult) => void;
    reject: (error: Error) => void;
  }[] = [];
  const controller = createCalendarController({
    read: (range) => {
      requests.push(range);
      return new Promise((resolve, reject) => replies.push({ resolve, reject }));
    },
    readCustom: async () => ({ status: "read", workouts: [] }),
    firstDayOfWeek: () => 1,
    localTodayDateKey: () => TODAY,
    publish: (state) => states.push(state),
  });
  return { controller, states, requests, replies, last: () => states.at(-1) };
}

describe("the calendar controller", () => {
  it("reads last week through two weeks ahead on open", async () => {
    const test = harness();
    const opened = test.controller.open();
    expect(test.last()).toEqual({
      kind: "loading",
      range: { firstRowStart: 19980105, rowCount: 4 },
    });
    expect(test.requests).toEqual([{ startDateKey: 19980105, endDateKey: 19980201 }]);
    test.replies[0]?.resolve(calendarRead(TODAY, null));
    await opened;
    expect(test.last()).toMatchObject({ kind: "ready", refresh: "idle" });
  });

  it("keeps only the newest reply when the athlete moves before a read returns", async () => {
    const test = harness();
    const first = test.controller.open();
    const second = test.controller.next();
    test.replies[1]?.resolve(calendarRead(TODAY, null));
    await second;
    test.replies[0]?.resolve(calendarRead(19980101, null));
    await first;
    expect(test.last()).toMatchObject({
      kind: "ready",
      read: { todayDateKey: TODAY },
      range: { firstRowStart: 19980112 },
    });
  });

  it("shows unavailable when the first read fails, and keeps the last calendar when a refresh fails", async () => {
    const test = harness();
    const first = test.controller.open();
    test.replies[0]?.reject(new Error("offline"));
    await first;
    expect(test.last()).toEqual({
      kind: "unavailable",
      range: { firstRowStart: 19980105, rowCount: 4 },
    });
    const retry = test.controller.refresh();
    test.replies[1]?.resolve(calendarRead(TODAY, null));
    await retry;
    const refresh = test.controller.refresh();
    expect(test.last()).toMatchObject({ kind: "ready", refresh: "refreshing" });
    test.replies[2]?.resolve({ status: "refused", reason: "no-active-plan" });
    await refresh;
    expect(test.last()).toMatchObject({ kind: "ready", refresh: "failed" });
  });

  it("asks the read to wait for the drain a sync started only when the Calendar is already shown", async () => {
    const test = harness();
    void test.controller.open();
    const loading = test.controller.refreshAfterSync();
    test.replies[1]?.resolve(calendarRead(TODAY, null));
    await loading;
    const synced = test.controller.refreshAfterSync();
    expect(test.last()).toMatchObject({ kind: "ready", refresh: "refreshing" });
    test.replies[2]?.resolve(calendarRead(TODAY, null));
    await synced;
    const again = test.controller.refresh();
    test.replies[3]?.resolve(calendarRead(TODAY, null));
    await again;
    const shown = { startDateKey: 19980105, endDateKey: 19980201 };
    expect(test.requests).toEqual([shown, shown, { ...shown, afterSync: true }, shown]);
  });

  it("returns to today's rows and jumps to a chosen week", async () => {
    const test = harness();
    void test.controller.previous();
    void test.controller.today();
    void test.controller.showWeekOf(19980126);
    expect(test.requests.map((request) => request.startDateKey)).toEqual([
      19971229, 19980105, 19980119,
    ]);
  });

  it("keeps showing the last read's rows until the next read lands, and after it fails", async () => {
    const test = harness();
    const first = test.controller.open();
    test.replies[0]?.resolve(calendarRead(TODAY, null));
    await first;
    const next = test.controller.next();
    expect(test.last()).toMatchObject({
      kind: "ready",
      refresh: "refreshing",
      range: { firstRowStart: 19980105 },
    });
    test.replies[1]?.reject(new Error("offline"));
    await next;
    expect(test.last()).toMatchObject({
      kind: "ready",
      refresh: "failed",
      range: { firstRowStart: 19980105 },
    });
    void test.controller.refresh();
    expect(test.requests.at(-1)?.startDateKey).toBe(19980105);
    void test.controller.next();
    expect(test.requests.at(-1)?.startDateKey).toBe(19980112);
    void test.controller.open();
    expect(test.requests.at(-1)?.startDateKey).toBe(19980105);
  });

  it("applies an edit to the shown read and to a read already under way, but not to a later read", async () => {
    const test = harness();
    const disconnect = (read: PlanCalendarRead): PlanCalendarRead => ({
      ...read,
      calendarConnected: false,
    });
    const first = test.controller.open();
    test.replies[0]?.resolve(calendarRead(TODAY, null));
    await first;
    test.controller.update(disconnect);
    expect(test.requests).toHaveLength(1);
    expect(test.last()).toMatchObject({ refresh: "idle", read: { calendarConnected: false } });
    const underWay = test.controller.refresh();
    test.controller.update(disconnect);
    test.replies[1]?.resolve(calendarRead(TODAY, null));
    await underWay;
    expect(test.last()).toMatchObject({ refresh: "idle", read: { calendarConnected: false } });
    const later = test.controller.refresh();
    test.replies[2]?.resolve(calendarRead(TODAY, null));
    await later;
    expect(test.last()).toMatchObject({ refresh: "idle", read: { calendarConnected: true } });
  });
});
