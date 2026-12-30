import { describe, expect, it, vi } from "vitest";
import type { DesktopUpdateController, DesktopUpdateState } from "../src/main/update-controller.js";
import {
  followDesktopUpdateUsage,
  type DesktopUpdateUsageEvent,
} from "../src/main/update-usage.js";

function setup(options: { readonly installsOnQuit?: boolean } = {}) {
  let state: DesktopUpdateState = { status: "idle" };
  let subscriber: ((next: DesktopUpdateState) => void) | undefined;
  const unsubscribe = vi.fn();
  const publish = (next: DesktopUpdateState): void => {
    state = next;
    subscriber?.(next);
  };
  let finishCheck: (() => void) | undefined;
  const controller: DesktopUpdateController = {
    state: () => state,
    start: vi.fn(async () => {}),
    check: vi.fn<DesktopUpdateController["check"]>(
      () =>
        new Promise((resolve) => {
          finishCheck = () => resolve(state);
        }),
    ),
    restart: vi.fn<DesktopUpdateController["restart"]>(() => state),
    subscribe: vi.fn((listener) => {
      subscriber = listener;
      return unsubscribe;
    }),
    isInstallRequested: () => false,
    completeInstallAfterDrain: vi.fn<DesktopUpdateController["completeInstallAfterDrain"]>(
      () => "not-requested",
    ),
    close: vi.fn(),
  };
  const events: DesktopUpdateUsageEvent[] = [];
  const expected: Array<readonly [string, string]> = [];
  const followed = followDesktopUpdateUsage({
    controller,
    record: (event) => events.push(event),
    expectUpdate: (toVersion, how) => expected.push([toVersion, how]),
    installsOnQuit: options.installsOnQuit ?? true,
  });
  return {
    events,
    expected,
    followed,
    publish,
    unsubscribe,
    finishCheck: async () => {
      finishCheck?.();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe("desktop update usage events", () => {
  it("reports an automatic check that found nothing new", () => {
    const test = setup();
    test.publish({ status: "checking" });
    test.publish({ status: "current" });
    expect(test.events).toEqual([
      { name: "update_check_finished", properties: { trigger: "auto", result: "current" } },
    ]);
    expect(test.expected).toEqual([]);
  });

  it("marks a check started from the app as manual, and only that check", async () => {
    const test = setup();
    const checking = test.followed.controller.check();
    test.publish({ status: "checking" });
    test.publish({ status: "current" });
    await test.finishCheck();
    await checking;
    test.publish({ status: "checking" });
    test.publish({ status: "current" });
    expect(test.events.map((event) => event.properties)).toEqual([
      { trigger: "manual", result: "current" },
      { trigger: "auto", result: "current" },
    ]);
  });

  it("does not label the next automatic check manual when a manual check never ran", async () => {
    const test = setup();
    test.publish({ status: "downloaded", version: "0.17.0" });
    const checking = test.followed.controller.check();
    await test.finishCheck();
    await checking;
    test.publish({ status: "checking" });
    test.publish({ status: "current" });
    expect(test.events.at(-1)).toEqual({
      name: "update_check_finished",
      properties: { trigger: "auto", result: "current" },
    });
  });

  it("follows a found update through download and remembers it installs on quit", () => {
    const test = setup();
    test.publish({ status: "checking" });
    test.publish({ status: "downloading", version: "0.17.0" });
    test.publish({ status: "downloading", version: "0.17.0", progress: { percent: 40 } as never });
    test.publish({ status: "preparing", version: "0.17.0" });
    test.publish({ status: "downloaded", version: "0.17.0" });
    expect(test.events).toEqual([
      { name: "update_check_finished", properties: { trigger: "auto", result: "available" } },
      { name: "update_downloaded", properties: { to_version: "0.17.0" } },
    ]);
    expect(test.expected).toEqual([["0.17.0", "on-quit"]]);
  });

  it("remembers a restart from the button, and nothing on quit where the app does not install on quit", () => {
    const test = setup({ installsOnQuit: false });
    test.publish({ status: "downloaded", version: "0.17.0" });
    expect(test.expected).toEqual([]);
    test.publish({ status: "installing", version: "0.17.0" });
    expect(test.expected).toEqual([["0.17.0", "restart-button"]]);
  });

  it("reports failed checks and downloads with their stage", () => {
    const test = setup();
    test.publish({ status: "checking" });
    test.publish({ status: "failed", stage: "check" });
    test.publish({ status: "checking" });
    test.publish({ status: "downloading", version: "0.17.0" });
    test.publish({ status: "restart-required", stage: "download" });
    expect(test.events).toEqual([
      { name: "update_check_finished", properties: { trigger: "auto", result: "failed" } },
      { name: "update_failed", properties: { stage: "check", outcome: "failed" } },
      { name: "update_check_finished", properties: { trigger: "auto", result: "available" } },
      { name: "update_failed", properties: { stage: "download", outcome: "restart-required" } },
    ]);
  });

  it("stops following when disposed", () => {
    const test = setup();
    test.followed.dispose();
    expect(test.unsubscribe).toHaveBeenCalledOnce();
  });
});
