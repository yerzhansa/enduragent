import { describe, expect, it, vi } from "vitest";
import type { WindowsStore, WindowsStoreCall } from "../src/main/windows-store-binding.js";
import { probeWindowsStoreBinding } from "../src/main/windows-store-binding-probe.js";

vi.mock("electron", () => ({ app: {}, BrowserWindow: class {} }));

const ownerWindow = Buffer.alloc(8, 1);

function answered<Value>(value: Value): WindowsStoreCall<Value> {
  return { answer: Promise.resolve({ status: "completed", value }), cancel: vi.fn() };
}

function fakeStore(overrides: Partial<WindowsStore> = {}): WindowsStore {
  const forbidden = (): never => {
    throw new Error("the check must not download or install");
  };
  return {
    getUpdates: () => answered({ packages: [], handle: {} }),
    canSilentlyDownload: () => answered(false),
    trySilentDownload: forbidden,
    requestDownload: forbidden,
    trySilentDownloadAndInstall: forbidden,
    requestDownloadAndInstall: forbidden,
    registerRestart: () => ({ status: "completed", value: undefined }),
    unregisterRestart: () => ({ status: "completed", value: undefined }),
    ...overrides,
  };
}

function probe(store: WindowsStore) {
  return probeWindowsStoreBinding({
    loaded: { status: "available", store },
    packageIdentity: true,
    ownerWindow,
    answerTimeoutMs: 1,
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
    const registerRestart = vi.fn(fakeStore().registerRestart);
    const report = await probe(
      fakeStore({
        getUpdates: () => ({
          answer: Promise.resolve({ status: "failed", hresult: 0x80070525 }),
          cancel: vi.fn(),
        }),
        registerRestart,
      }),
    );
    expect(report).toMatchObject({
      binding: "available",
      packageIdentity: true,
      canSilentlyDownload: { status: "completed", value: false },
      updates: { status: "failed", hresult: "0x80070525" },
      registerRestart: { status: "completed", value: null },
      unregisterRestart: { status: "completed", value: null },
    });
    expect(registerRestart).toHaveBeenCalledWith('--probe "two words"');
  });

  it("cancels a call that Windows does not answer in time", async () => {
    const cancel = vi.fn();
    const silent = { answer: new Promise<never>(() => {}), cancel };
    const report = await probe(fakeStore({ canSilentlyDownload: () => silent }));
    expect(report).toMatchObject({ canSilentlyDownload: { status: "timed-out" } });
    expect(cancel).toHaveBeenCalledOnce();
  });
});
