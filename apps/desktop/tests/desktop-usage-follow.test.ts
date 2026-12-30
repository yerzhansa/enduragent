import { describe, expect, it, vi } from "vitest";
import { followDesktopUsage } from "../src/main/desktop-usage-follow.js";
import type { DesktopUpdateController, DesktopUpdateState } from "../src/main/update-controller.js";

function setup(platform: NodeJS.Platform = "darwin") {
  let state: DesktopUpdateState = { status: "idle" };
  let subscriber: ((next: DesktopUpdateState) => void) | undefined;
  const unsubscribe = vi.fn();
  const controller: DesktopUpdateController = {
    state: () => state,
    start: vi.fn(async () => {}),
    check: vi.fn<DesktopUpdateController["check"]>(async () => state),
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
  const order: string[] = [];
  const recorded: unknown[] = [];
  const usage = {
    record: vi.fn((event: unknown) => void recorded.push(event)),
    expectUpdate: vi.fn(),
    settled: vi.fn(async () => void order.push("settled")),
    close: vi.fn(() => void order.push("closed")),
  };
  const follow = followDesktopUsage(usage, controller, platform);
  const publish = (next: DesktopUpdateState): void => {
    state = next;
    subscriber?.(next);
  };
  return { follow, usage, recorded, order, publish, unsubscribe };
}

describe("desktop usage follow", () => {
  it("records a startup error by its cause, and an unknown cause as unavailable", () => {
    const test = setup();
    test.follow.startupError("malformed");
    test.follow.startupError("restart-exhausted");
    test.follow.startupError("/Users/someone/private/path");
    expect(test.recorded).toEqual([
      { name: "startup_error_shown", properties: { cause: "malformed" } },
      { name: "startup_error_shown", properties: { cause: "service-stopped" } },
      { name: "startup_error_shown", properties: { cause: "unavailable" } },
    ]);
  });

  it("records which tray item was used", () => {
    const test = setup();
    test.follow.trayItem("quit");
    expect(test.recorded).toEqual([{ name: "tray_item_used", properties: { item: "quit" } }]);
  });

  it("records update events from the controller it wraps", () => {
    const test = setup();
    test.publish({ status: "checking" });
    test.publish({ status: "current" });
    expect(test.recorded).toEqual([
      { name: "update_check_finished", properties: { trigger: "auto", result: "current" } },
    ]);
  });

  it("stops following updates, then waits for pending events before it closes", async () => {
    const test = setup();
    await test.follow.close();
    expect(test.unsubscribe).toHaveBeenCalledTimes(1);
    expect(test.order).toEqual(["settled", "closed"]);
  });
});
