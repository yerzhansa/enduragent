import { describe, expect, it } from "vitest";
import type { DesktopDaemonLifecycleState } from "../src/main/daemon-lifecycle.js";
import { reopenMainWindow } from "../src/main/main-window-reopen.js";

function fakeWindow(page: { crashed: boolean; minimized: boolean }) {
  const calls: string[] = [];
  return {
    calls,
    webContents: { isCrashed: () => page.crashed },
    isMinimized: () => page.minimized,
    restore: () => {
      calls.push("restore");
    },
    show: () => {
      calls.push("show");
    },
    focus: () => {
      calls.push("focus");
    },
    destroy: () => {
      calls.push("destroy");
    },
  };
}

type FakeWindow = ReturnType<typeof fakeWindow>;

const ready: DesktopDaemonLifecycleState = { status: "ready", generation: 4 };

function reloadAnswering(accepted: boolean) {
  const reloads: { window: FakeWindow; generation: number }[] = [];
  return {
    reloads,
    reload: (window: FakeWindow, generation: number) => {
      reloads.push({ window, generation });
      window.calls.push("reload");
      return accepted;
    },
  };
}

describe("reopening the main window", () => {
  it("restores, shows, and focuses a live window without reloading its page", () => {
    const window = fakeWindow({ crashed: false, minimized: true });
    const { reloads, reload } = reloadAnswering(true);

    expect(reopenMainWindow(window, { daemon: ready, reload, reveal: true })).toBe(window);
    expect(window.calls).toEqual(["restore", "show", "focus"]);
    expect(reloads).toEqual([]);
  });

  it("reloads a crashed page for the current daemon generation, then shows the window", () => {
    const window = fakeWindow({ crashed: true, minimized: false });
    const { reloads, reload } = reloadAnswering(true);

    expect(reopenMainWindow(window, { daemon: ready, reload, reveal: true })).toBe(window);
    expect(reloads).toEqual([{ window, generation: 4 }]);
    expect(window.calls).toEqual(["reload", "show", "focus"]);
  });

  it("destroys a crashed window whose reload is refused so the caller builds a new one", () => {
    const window = fakeWindow({ crashed: true, minimized: false });
    const { reload } = reloadAnswering(false);

    expect(reopenMainWindow(window, { daemon: ready, reload, reveal: true })).toBeNull();
    expect(window.calls).toEqual(["reload", "destroy"]);
  });

  it.each<DesktopDaemonLifecycleState>([
    { status: "starting" },
    { status: "recovering", generation: 4 },
    { status: "closing", generation: 4 },
  ])("leaves a crashed page for later while the coach is $status", (daemon) => {
    const window = fakeWindow({ crashed: true, minimized: false });
    const { reloads, reload } = reloadAnswering(true);

    expect(reopenMainWindow(window, { daemon, reload, reveal: true })).toBe(window);
    expect(reloads).toEqual([]);
    expect(window.calls).toEqual(["show", "focus"]);
  });

  it("reloads a crashed page without showing a hidden acceptance window", () => {
    const window = fakeWindow({ crashed: true, minimized: true });
    const { reload } = reloadAnswering(true);

    expect(reopenMainWindow(window, { daemon: ready, reload, reveal: false })).toBe(window);
    expect(window.calls).toEqual(["reload"]);
  });

  it("asks the caller to build a window when none exists", () => {
    const { reloads, reload } = reloadAnswering(true);

    expect(reopenMainWindow<FakeWindow>(null, { daemon: ready, reload, reveal: true })).toBeNull();
    expect(reloads).toEqual([]);
  });
});
