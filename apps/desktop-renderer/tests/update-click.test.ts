import { describe, expect, it, vi } from "vitest";
import {
  createDesktopUpdateController,
  type DesktopUpdateBridge,
  type DesktopUpdateState,
  type DesktopUpdateView,
} from "../src/update/controller";

const VERSION = "0.18.0";
const PROGRESS = {
  percent: 40,
  transferredBytes: 40,
  totalBytes: 100,
  bytesPerSecond: 0,
} as const;

async function startController(initial: DesktopUpdateState) {
  let click = (): void => undefined;
  let push = (_state: DesktopUpdateState): void => undefined;
  const bridge = {
    getUpdateState: vi.fn(async () => initial),
    checkForUpdates: vi.fn(async (): Promise<DesktopUpdateState> => initial),
    downloadUpdate: vi.fn(async (): Promise<DesktopUpdateState> => initial),
    restartToUpdate: vi.fn(async (): Promise<DesktopUpdateState> => initial),
    onUpdateState(listener: (state: DesktopUpdateState) => void) {
      push = listener;
      return () => undefined;
    },
  } satisfies DesktopUpdateBridge;
  const render = vi.fn<DesktopUpdateView["render"]>();
  const controller = createDesktopUpdateController({
    bridge,
    view: {
      bind(handler) {
        click = handler;
      },
      render,
      dispose: () => undefined,
    },
  });
  await controller.start();
  return {
    bridge,
    render,
    click: () => click(),
    push: (state: DesktopUpdateState) => push(state),
    calls: () => ({
      check: bridge.checkForUpdates.mock.calls.length,
      download: bridge.downloadUpdate.mock.calls.length,
      restart: bridge.restartToUpdate.mock.calls.length,
    }),
  };
}

function heldReply() {
  let resolve!: (state: DesktopUpdateState) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<DesktopUpdateState>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { resolve, reject, wait: () => promise };
}

const NOTHING = { check: 0, download: 0, restart: 0 };
const CHECK = { ...NOTHING, check: 1 };
const DOWNLOAD = { ...NOTHING, download: 1 };
const RESTART = { ...NOTHING, restart: 1 };

describe("a click on an update button", () => {
  it.each([
    [{ status: "idle" }, CHECK],
    [{ status: "current" }, CHECK],
    [{ status: "failed", stage: "check" }, CHECK],
    [{ status: "failed", stage: "download" }, CHECK],
    [{ status: "failed", stage: "install" }, CHECK],
    [{ status: "available" }, DOWNLOAD],
    [{ status: "available", version: VERSION }, DOWNLOAD],
    [{ status: "available", notice: "not-started" }, DOWNLOAD],
    [{ status: "available", notice: "download-failed" }, DOWNLOAD],
    [{ status: "available", notice: "not-installed" }, DOWNLOAD],
    [{ status: "downloaded" }, RESTART],
    [{ status: "downloaded", version: VERSION }, RESTART],
    [{ status: "downloaded", notice: "not-started" }, RESTART],
    [{ status: "downloaded", notice: "not-installed" }, RESTART],
    [{ status: "disabled" }, NOTHING],
    [{ status: "store-managed" }, NOTHING],
    [{ status: "checking" }, NOTHING],
    [{ status: "asking-store" }, NOTHING],
    [{ status: "asking-permission" }, NOTHING],
    [{ status: "asking-restart" }, NOTHING],
    [{ status: "downloading" }, NOTHING],
    [{ status: "downloading", progress: PROGRESS }, NOTHING],
    [{ status: "downloading", progress: PROGRESS, afterClick: true }, NOTHING],
    [{ status: "preparing", version: VERSION }, NOTHING],
    [{ status: "installing", version: VERSION }, NOTHING],
    [{ status: "installing", installCall: "silent" }, NOTHING],
    [{ status: "installing", installCall: "window" }, NOTHING],
    [{ status: "restart-required", stage: "check" }, NOTHING],
    [{ status: "restart-required", stage: "download" }, NOTHING],
    [{ status: "a-state-from-a-newer-app" } as unknown as DesktopUpdateState, NOTHING],
  ] satisfies readonly (readonly [DesktopUpdateState, typeof NOTHING])[])(
    "in %j sends %j",
    async (state, expected) => {
      const subject = await startController(state);
      subject.click();
      await Promise.resolve();
      expect(subject.calls()).toEqual(expected);
    },
  );

  it("waits for the first state before it asks for a download", async () => {
    const first = heldReply();
    const bridge = {
      getUpdateState: first.wait,
      checkForUpdates: vi.fn(async (): Promise<DesktopUpdateState> => ({ status: "current" })),
      downloadUpdate: vi.fn(async (): Promise<DesktopUpdateState> => ({ status: "available" })),
      restartToUpdate: vi.fn(async (): Promise<DesktopUpdateState> => ({ status: "downloaded" })),
      onUpdateState: () => () => undefined,
    };
    let click = (): void => undefined;
    const controller = createDesktopUpdateController({
      bridge,
      view: { bind: (next) => (click = next), render: vi.fn(), dispose: vi.fn() },
    });
    const started = controller.start();
    click();
    first.resolve({ status: "available" });
    await started;
    expect(bridge.downloadUpdate).not.toHaveBeenCalled();
    click();
    await vi.waitFor(() => expect(bridge.downloadUpdate).toHaveBeenCalledOnce());
    expect(bridge.checkForUpdates).not.toHaveBeenCalled();
  });
});

describe("the time between a click on Download update and the next state", () => {
  const available = { status: "available", notice: "not-installed" } as const;

  it("names the download as pending and takes no second click", async () => {
    const subject = await startController(available);
    subject.bridge.downloadUpdate.mockImplementation(heldReply().wait);
    subject.click();
    expect(subject.render).toHaveBeenLastCalledWith(available, {
      pendingAction: "requesting-download",
    });
    subject.click();
    await Promise.resolve();
    expect(subject.calls()).toEqual(DOWNLOAD);
  });

  it("ends with the answer when no state came before it", async () => {
    const subject = await startController(available);
    subject.bridge.downloadUpdate.mockResolvedValue({ status: "asking-store" });
    subject.click();
    await vi.waitFor(() =>
      expect(subject.render).toHaveBeenLastCalledWith({ status: "asking-store" }),
    );
  });

  it("keeps a state that came before the answer", async () => {
    const reply = heldReply();
    const subject = await startController(available);
    subject.bridge.downloadUpdate.mockImplementation(reply.wait);
    subject.click();
    subject.push({ status: "asking-permission" });
    reply.resolve({ status: "asking-store" });
    await vi.waitFor(() =>
      expect(subject.render).toHaveBeenLastCalledWith({ status: "asking-permission" }),
    );
  });
});

describe("a click whose call fails", () => {
  it.each([
    [{ status: "available", version: VERSION, notice: "download-failed" }, "downloadUpdate"],
    [{ status: "available" }, "downloadUpdate"],
    [{ status: "downloaded", notice: "not-installed" }, "restartToUpdate"],
    [{ status: "downloaded" }, "restartToUpdate"],
  ] satisfies readonly (readonly [DesktopUpdateState, "downloadUpdate" | "restartToUpdate"])[])(
    "keeps %j and takes the next click after %s failed",
    async (state, method) => {
      const subject = await startController(state);
      subject.bridge[method].mockRejectedValueOnce(new Error("synthetic"));
      subject.click();
      await vi.waitFor(() => expect(subject.render).toHaveBeenLastCalledWith(state));
      subject.click();
      await vi.waitFor(() => expect(subject.bridge[method]).toHaveBeenCalledTimes(2));
      const shown = subject.render.mock.calls.map(([next]) => next.status);
      expect(shown).not.toContain("failed");
    },
  );

  it("keeps the last pushed state when the download call fails after it", async () => {
    const reply = heldReply();
    const subject = await startController({ status: "available" });
    subject.bridge.downloadUpdate.mockImplementation(reply.wait);
    subject.click();
    subject.push({ status: "downloading", afterClick: true });
    reply.reject(new Error("synthetic"));
    await vi.waitFor(() =>
      expect(subject.render).toHaveBeenLastCalledWith({ status: "downloading", afterClick: true }),
    );
  });
});
