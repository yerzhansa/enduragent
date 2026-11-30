import type { PlanCalendarOldPlanCleanup, PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import { SENDING_POLLS } from "../src/calendar/approve-controller";
import {
  CLEANUP_WATCH_POLLS,
  createCleanupController,
  type CleanupBannerState,
} from "../src/calendar/cleanup-controller";
import type { PlanCalendarRead } from "../src/calendar/grid";
import { calendarRead, plan, week, workout } from "./calendar-fixture";

const MONDAY = 19980105;
const FAILED_AT = Date.UTC(1998, 0, 7, 13, 12);
const FAILED_AGAIN_AT = Date.UTC(1998, 0, 7, 13, 20);

function newPlanRead(
  oldPlanCleanup: PlanCalendarOldPlanCleanup | null,
  copy: "plan-only" | "on-intervals" = "plan-only",
): PlanCalendarRead {
  const sent = copy === "on-intervals";
  return {
    ...calendarRead(
      19980107,
      plan(
        MONDAY,
        [
          week(1, MONDAY, { status: sent ? { kind: "on-intervals" } : { kind: "due" } }),
          week(2, 19980112, { status: sent ? { kind: "on-intervals" } : { kind: "due" } }),
          week(3, 19980119, { status: { kind: "goes-out", onDateKey: 19980112 } }),
        ],
        [
          workout(1, 19980108, {
            copy: sent ? { kind: "on-intervals", owner: "plan" } : { kind: "plan-only" },
          }),
          workout(2, 19980113, {
            copy: sent ? { kind: "on-intervals", owner: "plan" } : { kind: "plan-only" },
          }),
          workout(3, 19980120, { copy: { kind: "plan-only" } }),
        ],
      ),
    ),
    oldPlanCleanup,
  };
}

function failed(
  left: number,
  extra: Partial<Extract<PlanCalendarOldPlanCleanup, { status: "failed" }>> = {},
): PlanCalendarOldPlanCleanup {
  return {
    status: "failed",
    closed: "replaced",
    left,
    failedAtMs: FAILED_AT,
    reason: "refused",
    quiet: false,
    ...extra,
  };
}

function harness(
  sendAgain: () => Promise<PlanCalendarRpcResult> = async () => ({ status: "sending" }),
) {
  const states: CleanupBannerState[] = [];
  const later: { readonly run: () => void; readonly delayMs: number; live: boolean }[] = [];
  const order: string[] = [];
  const refresh = vi.fn(() => {
    order.push("refresh");
  });
  const send = vi.fn(async () => {
    order.push("send-again");
    return sendAgain();
  });
  const controller = createCleanupController({
    sendAgain: send,
    refresh,
    later: (delayMs, run) => {
      const timer = { run, delayMs, live: true };
      later.push(timer);
      return () => {
        timer.live = false;
      };
    },
    publish: (state) => states.push(state),
  });
  const fire = (): void => {
    const timer = later.filter((entry) => entry.live).at(-1);
    if (timer === undefined) return;
    timer.live = false;
    timer.run();
  };
  const live = (): number => later.filter((entry) => entry.live).length;
  const delays = (): number[] => later.filter((entry) => entry.live).map((entry) => entry.delayMs);
  controller.pageOpened();
  return {
    controller,
    states,
    fire,
    live,
    delays,
    order,
    refresh,
    send,
    last: () => states.at(-1),
  };
}

describe("the old Plan's cleanup banner", () => {
  it("re-reads every 15 seconds while it shows, so a background try that works removes it", () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(3)), "idle");
    expect(test.last()).toMatchObject({ kind: "failed" });
    expect(test.delays()).toEqual([15_000]);
    test.fire();
    expect(test.refresh).toHaveBeenCalledOnce();
    test.controller.observe(newPlanRead(failed(3, { failedAtMs: FAILED_AGAIN_AT })), "idle");
    expect(test.last()).toMatchObject({ kind: "failed", failedAtMs: FAILED_AGAIN_AT });
    test.fire();
    test.controller.observe(newPlanRead(null, "on-intervals"), "idle");
    expect(test.last()).toEqual({ kind: "hidden" });
    expect(test.live()).toBe(0);
  });

  it("re-reads every 15 seconds while a failed cleanup still waits quietly", () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(3, { quiet: true })), "idle");
    expect(test.last()).toEqual({ kind: "hidden" });
    expect(test.delays()).toEqual([15_000]);
  });

  it("stops re-reading when the athlete leaves the Calendar, and reads again when they come back", () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(3)), "idle");
    test.controller.pageClosed();
    expect(test.live()).toBe(0);
    test.controller.observe(newPlanRead(failed(3)), "idle");
    expect(test.live()).toBe(0);
    test.controller.pageOpened();
    test.controller.observe(newPlanRead(failed(3)), "idle");
    expect(test.delays()).toEqual([15_000]);
  });

  it("stops re-reading while the window is hidden, and reads again once it shows", () => {
    const test = harness();
    test.controller.observe(
      newPlanRead({ status: "running", closed: "replaced", left: 3 }),
      "idle",
    );
    expect(test.live()).toBe(1);
    test.controller.windowShown(false);
    expect(test.live()).toBe(0);
    test.controller.observe(newPlanRead(failed(3)), "idle");
    expect(test.live()).toBe(0);
    test.controller.windowShown(true);
    expect(test.refresh).toHaveBeenCalledOnce();
  });

  it("shows an ended Plan's cleanup with no Plan active, and Retry carries on", async () => {
    const test = harness();
    test.controller.observe(
      { ...calendarRead(19980107, null), oldPlanCleanup: failed(3, { closed: "ended" }) },
      "idle",
    );
    expect(test.last()).toEqual({
      kind: "failed",
      closed: "ended",
      left: 3,
      failedAtMs: FAILED_AT,
      reason: "refused",
    });
    await test.controller.retry();
    expect(test.send).toHaveBeenCalledOnce();
    expect(test.last()).toEqual({
      kind: "retrying",
      closed: "ended",
      left: 3,
      step: { kind: "removing", count: 3 },
    });
  });

  it("waits while the background still has tries left, then shows the count, time and reason", () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(3, { quiet: true })), "idle");
    expect(test.last()).toEqual({ kind: "hidden" });
    test.controller.observe(newPlanRead(failed(3)), "idle");
    expect(test.last()).toEqual({
      kind: "failed",
      closed: "replaced",
      left: 3,
      failedAtMs: FAILED_AT,
      reason: "refused",
    });
  });

  it("shows after Not now in the Approve sheet's Removing failed state, though tries are left", () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(2, { reason: "no-answer", quiet: true })), "idle");
    expect(test.last()).toEqual({ kind: "hidden" });
    test.controller.keepShowing();
    expect(test.last()).toEqual({
      kind: "failed",
      closed: "replaced",
      left: 2,
      failedAtMs: FAILED_AT,
      reason: "no-answer",
    });
  });

  it("waits for the background again on a later cleanup once the earlier one is done", async () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(2, { quiet: true })), "idle");
    test.controller.keepShowing();
    expect(test.last()).toMatchObject({ kind: "failed" });
    test.controller.observe(newPlanRead(null, "on-intervals"), "idle");
    expect(test.last()).toEqual({ kind: "hidden" });
    test.controller.observe(newPlanRead(failed(4, { quiet: true })), "idle");
    expect(test.last()).toEqual({ kind: "hidden" });
  });

  it("reads the open Calendar again while a cleanup is pending, so the banner shows when it fails", () => {
    const test = harness();
    test.controller.observe(
      newPlanRead({ status: "running", closed: "replaced", left: 3 }),
      "idle",
    );
    test.controller.keepShowing();
    expect(test.last()).toEqual({ kind: "hidden" });
    test.fire();
    expect(test.refresh).toHaveBeenCalledOnce();
    test.controller.observe(newPlanRead(failed(3, { quiet: true })), "idle");
    expect(test.last()).toMatchObject({ kind: "failed", left: 3 });
    test.controller.observe(
      newPlanRead({ status: "running", closed: "replaced", left: 3 }),
      "idle",
    );
    expect(test.last(), "a background try does not hide the banner").toMatchObject({
      kind: "failed",
      left: 3,
    });
    expect(test.delays(), "and reads again only every 15 seconds while the banner shows").toEqual([
      15_000,
    ]);
  });

  it("stops reading a running cleanup again after its budget until the Calendar opens again", () => {
    const test = harness();
    const running = newPlanRead({ status: "running", closed: "replaced", left: 3 });
    for (let poll = 0; poll < CLEANUP_WATCH_POLLS + 3; poll += 1) {
      test.controller.observe(running, "idle");
      test.fire();
    }
    expect(test.refresh).toHaveBeenCalledTimes(CLEANUP_WATCH_POLLS);
    test.controller.pageOpened();
    test.controller.observe(running, "idle");
    test.fire();
    expect(test.refresh).toHaveBeenCalledTimes(CLEANUP_WATCH_POLLS + 1);
  });

  it("runs Retry in G8's order and comes back with the new time when it fails again", async () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(3)), "idle");
    await test.controller.retry();
    expect(test.order).toEqual(["send-again", "refresh"]);
    expect(test.last()).toEqual({
      kind: "retrying",
      closed: "replaced",
      left: 3,
      step: { kind: "removing", count: 3 },
    });
    test.controller.observe(
      newPlanRead({ status: "running", closed: "replaced", left: 2 }),
      "idle",
    );
    expect(test.last()).toEqual({
      kind: "retrying",
      closed: "replaced",
      left: 3,
      step: { kind: "removing", count: 2 },
    });
    test.controller.observe(
      newPlanRead({ status: "running", closed: "replaced", left: 0 }),
      "idle",
    );
    expect(test.last()).toEqual({
      kind: "retrying",
      closed: "replaced",
      left: 3,
      step: { kind: "checking", count: 3 },
    });
    test.controller.observe(newPlanRead(failed(2, { failedAtMs: FAILED_AGAIN_AT })), "idle");
    expect(test.last()).toEqual({
      kind: "failed",
      closed: "replaced",
      left: 2,
      failedAtMs: FAILED_AGAIN_AT,
      reason: "refused",
    });
  });

  it("sends the new Plan's weeks after the cleanup and then goes", async () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(1)), "idle");
    await test.controller.retry();
    test.controller.observe(newPlanRead(null), "idle");
    expect(test.last()).toEqual({
      kind: "retrying",
      closed: "replaced",
      left: 1,
      step: { kind: "sending", count: 2 },
    });
    expect(test.live()).toBe(1);
    test.fire();
    expect(test.refresh).toHaveBeenCalledTimes(2);
    test.controller.observe(newPlanRead(null, "on-intervals"), "idle");
    expect(test.last()).toEqual({ kind: "hidden" });
  });

  it("stops waiting for the send after its poll budget", async () => {
    const test = harness();
    test.controller.observe(newPlanRead(failed(1)), "idle");
    await test.controller.retry();
    for (let poll = 0; poll <= SENDING_POLLS; poll += 1) {
      test.controller.observe(newPlanRead(null), "idle");
    }
    expect(test.last()).toEqual({ kind: "hidden" });
  });

  it("ignores reads until the app has reopened the cleanup, and does not retry twice", async () => {
    let answer: (value: PlanCalendarRpcResult) => void = () => undefined;
    const test = harness(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    test.controller.observe(newPlanRead(failed(3)), "idle");
    const retrying = test.controller.retry();
    test.controller.observe(newPlanRead(failed(3)), "idle");
    expect(test.last()).toEqual({
      kind: "retrying",
      closed: "replaced",
      left: 3,
      step: { kind: "removing", count: 3 },
    });
    await test.controller.retry();
    expect(test.send).toHaveBeenCalledOnce();
    answer({ status: "sending" });
    await retrying;
    expect(test.order).toEqual(["send-again", "refresh"]);
  });

  it("brings the banner back when the app does not answer Retry", async () => {
    const test = harness(async () => {
      throw new Error("Synthetic coach failure");
    });
    test.controller.observe(newPlanRead(failed(3)), "idle");
    await test.controller.retry();
    expect(test.refresh).not.toHaveBeenCalled();
    expect(test.last()).toEqual({
      kind: "failed",
      closed: "replaced",
      left: 3,
      failedAtMs: FAILED_AT,
      reason: "refused",
    });
  });
});
