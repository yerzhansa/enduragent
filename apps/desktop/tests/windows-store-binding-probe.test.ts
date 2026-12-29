import { performance } from "node:perf_hooks";
import { describe, expect, it, vi } from "vitest";
import { COMMAND_TIMEOUT_MS } from "../scripts/verify-windows-packaged-self-test.mjs";
import type {
  WindowsStore,
  WindowsStoreAnswer,
  WindowsStoreCall,
  WindowsStoreCancel,
  WindowsStoreUpdates,
} from "../src/main/windows-store-binding.js";
import {
  ANSWER_TIMEOUT_MS,
  probeWindowsStoreBinding,
} from "../src/main/windows-store-binding-probe.js";

vi.mock("electron", () => ({ app: {}, BrowserWindow: class {} }));

const ownerWindow = Buffer.alloc(8, 1);

const listedUpdates: WindowsStoreUpdates = { packages: [], handle: {} };

function canceledBy(value: WindowsStoreCancel): () => WindowsStoreAnswer<WindowsStoreCancel> {
  return () => ({ status: "completed", value });
}

function answered<Value>(value: Value): WindowsStoreCall<Value> {
  return {
    answer: Promise.resolve({ status: "completed", value }),
    cancel: canceledBy("ended-without-windows"),
  };
}

function startsAfter(
  startMs: number,
  cancelRunning = canceledBy("asked-windows"),
): WindowsStore["getUpdates"] {
  return (_ownerWindow, onStarted) => {
    let cancel = canceledBy("ended-without-windows");
    let end: (answer: { readonly status: "canceled" }) => void = () => undefined;
    const answer = new Promise<{ readonly status: "canceled" }>((resolve) => {
      end = resolve;
    });
    setTimeout(() => {
      cancel = cancelRunning;
      onStarted?.();
    }, startMs);
    return {
      answer,
      cancel: () => {
        end({ status: "canceled" });
        return cancel();
      },
    };
  };
}

function fakeStore(overrides: Partial<WindowsStore> = {}): WindowsStore {
  const forbidden = (): never => {
    throw new Error("the check must not download or install");
  };
  const refuseWrongUpdates: WindowsStore["trySilentDownload"] = (_ownerWindow, updates) => {
    if (updates.handle === listedUpdates.handle) forbidden();
    return {
      answer: Promise.resolve({ status: "failed", hresult: 0x80070057 }),
      cancel: canceledBy("ended-without-windows"),
    };
  };
  let restartRegistered = false;
  return {
    getUpdates: () => answered(listedUpdates),
    canSilentlyDownload: () => answered(false),
    trySilentDownload: refuseWrongUpdates,
    requestDownload: forbidden,
    trySilentDownloadAndInstall: forbidden,
    requestDownloadAndInstall: forbidden,
    registerRestart: () => {
      restartRegistered = true;
      return { status: "completed", value: undefined };
    },
    unregisterRestart: () => {
      restartRegistered = false;
      return { status: "completed", value: undefined };
    },
    getRestartFlags: () =>
      restartRegistered
        ? { status: "completed", value: 11 }
        : { status: "failed", hresult: 0x80070490 },
    ...overrides,
  };
}

function probe(store: WindowsStore, answerTimeoutMs = 1) {
  return probeWindowsStoreBinding({
    loaded: { status: "available", store },
    packageIdentity: true,
    ownerWindow,
    answerTimeoutMs,
    settleMs: 0,
  });
}

describe("packaged Windows Store module check", () => {
  it("says that a missing module is missing", async () => {
    await expect(
      probeWindowsStoreBinding({
        loaded: { status: "not-available", reason: "missing" },
        packageIdentity: true,
        ownerWindow,
      }),
    ).resolves.toEqual({ binding: "not-available", reason: "missing", packageIdentity: true });
  });

  it("reports every answer without downloading or installing", async () => {
    const store = fakeStore({
      getUpdates: () => ({
        answer: Promise.resolve({ status: "failed", hresult: 0x80070525 }),
        cancel: canceledBy("ended-without-windows"),
      }),
    });
    const registerRestart = vi.spyOn(store, "registerRestart");
    const report = await probe(store);
    expect(report).toMatchObject({
      binding: "available",
      packageIdentity: true,
      canSilentlyDownload: { status: "completed", value: false },
      updates: { status: "failed", hresult: "0x80070525" },
      wrongUpdates: { status: "failed", hresult: "0x80070057" },
      registerRestart: { status: "completed", value: null },
      restartFlags: { status: "completed", value: 11 },
      unregisterRestart: { status: "completed", value: null },
    });
    expect(report).not.toHaveProperty("cancel");
    expect(registerRestart).toHaveBeenCalledWith('--probe "two words"');
  });

  it("cancels a call that Windows does not answer in time", async () => {
    const cancel = vi.fn(canceledBy("asked-windows"));
    const silent = { answer: new Promise<never>(() => {}), cancel };
    const report = await probe(fakeStore({ canSilentlyDownload: () => silent }));
    expect(report).toMatchObject({ canSilentlyDownload: { status: "timed-out" } });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("reports before the self-test gives up, even if Windows answers nothing", async () => {
    const silent = () => ({
      answer: new Promise<never>(() => {}),
      cancel: canceledBy("asked-windows"),
    });
    const report = await probe(
      fakeStore({ canSilentlyDownload: silent, getUpdates: silent, trySilentDownload: silent }),
    );
    const waits = Object.values(report).filter(
      (answer) => typeof answer === "object" && answer.status === "timed-out",
    );
    expect(waits).toHaveLength(4);
    expect(waits.length * ANSWER_TIMEOUT_MS).toBeLessThan(COMMAND_TIMEOUT_MS);
  });

  it("measures how long a Store call stops the main process", async () => {
    const blockedMs = 50;
    const getUpdates = (): WindowsStoreCall<WindowsStoreUpdates> => {
      const until = performance.now() + blockedMs;
      while (performance.now() < until);
      return answered(listedUpdates);
    };
    const report = await probe(fakeStore({ getUpdates }));
    if (report.binding !== "available") throw new Error("the module was not asked");
    expect(report.updates.longestPauseMs).toBeGreaterThanOrEqual(blockedMs);
  });

  it("cancels a call only when Windows has it, however long the Store takes to open", async () => {
    const getUpdates = vi
      .fn<WindowsStore["getUpdates"]>(startsAfter(250))
      .mockImplementationOnce(() => answered(listedUpdates));
    const report = await probe(fakeStore({ getUpdates }), 5_000);
    expect(report).toMatchObject({
      canceledUpdates: { status: "canceled" },
      cancel: { status: "completed", value: "asked-windows" },
    });
    expect(getUpdates).toHaveBeenCalledTimes(2);
  });

  it("passes on the error when Windows refuses the cancel", async () => {
    const refusal: WindowsStoreAnswer<WindowsStoreCancel> = {
      status: "failed",
      hresult: 0x80004005,
    };
    const getUpdates = vi
      .fn<WindowsStore["getUpdates"]>(startsAfter(0, () => refusal))
      .mockImplementationOnce(() => answered(listedUpdates));
    const report = await probe(fakeStore({ getUpdates }), 5_000);
    expect(report).toMatchObject({ cancel: { status: "failed", hresult: "0x80004005" } });
  });
});
