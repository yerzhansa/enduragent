import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WINDOWS_STORE_BINDING_BUILD_DIRECTORY } from "../scripts/build-windows-store-binding.js";
import { WINDOWS_STORE_BINDING_ASAR_PATH } from "../scripts/package-inventory.mjs";
import {
  formatHresult,
  loadWindowsStoreBinding,
  resolveWindowsStoreBindingPath,
  WINDOWS_STORE_BINDING_ASAR_DIRECTORY,
  WINDOWS_STORE_BINDING_DEVELOPMENT_DIRECTORY,
  WINDOWS_STORE_BINDING_FILE_NAME,
  type WindowsStore,
} from "../src/main/windows-store-binding.js";

type Listener = (event: unknown) => void;

const ownerWindow = Buffer.alloc(8, 1);
const E_UNEXPECTED = 0x8000ffff;
const nativeStatus = {
  packageFamilyName: "Synthetic.App_0a1b2c3d4e5f6",
  packageBytes: 200,
  downloadedBytes: 50,
  packageProgress: 0.25,
  totalProgress: 0.25,
};
const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function packagedLocation() {
  const root = await mkdtemp(join(tmpdir(), "windows-store-binding-"));
  temporaryRoots.push(root);
  return {
    platform: "win32" as NodeJS.Platform,
    packaged: true,
    resourcesPath: root,
    applicationPath: join(root, "app.asar"),
  };
}

function fakeNative() {
  const listeners: Listener[] = [];
  const start = (...args: readonly unknown[]): object => {
    listeners.push(args.at(-1) as Listener);
    return { call: listeners.length };
  };
  const native = {
    getUpdates: vi.fn(start),
    canSilentlyDownload: vi.fn(start),
    trySilentDownload: vi.fn(start),
    requestDownload: vi.fn(start),
    trySilentDownloadAndInstall: vi.fn(start),
    requestDownloadAndInstall: vi.fn(start),
    cancel: vi.fn((): unknown => 0),
    registerRestart: vi.fn((_commandLine: string): unknown => 0),
    unregisterRestart: vi.fn((): unknown => 0),
    getRestartFlags: vi.fn((): unknown => ({ type: "completed", value: 11 })),
  };
  return { native, emit: (event: unknown): void => listeners.at(-1)?.(event) };
}

async function openStore(native: unknown): Promise<WindowsStore> {
  const loaded = loadWindowsStoreBinding(await packagedLocation(), () => native);
  if (loaded.status !== "available") throw new Error(`store was ${loaded.reason}`);
  return loaded.store;
}

describe("Windows Store module path", () => {
  it("agrees with the package and the build script", () => {
    expect(posix.join(WINDOWS_STORE_BINDING_ASAR_DIRECTORY, WINDOWS_STORE_BINDING_FILE_NAME)).toBe(
      WINDOWS_STORE_BINDING_ASAR_PATH,
    );
    expect(WINDOWS_STORE_BINDING_DEVELOPMENT_DIRECTORY).toBe(WINDOWS_STORE_BINDING_BUILD_DIRECTORY);
  });

  it("is outside app.asar in a package and in dist during development", async () => {
    const location = await packagedLocation();
    expect(resolveWindowsStoreBindingPath(location)).toBe(
      join(location.resourcesPath, "app.asar.unpacked", "native", "windows-store-binding.node"),
    );
    expect(resolveWindowsStoreBindingPath({ ...location, packaged: false })).toBe(
      join(location.applicationPath, "dist/windows-store-binding/windows-store-binding.node"),
    );
    expect(resolveWindowsStoreBindingPath({ ...location, resourcesPath: "." })).toBeUndefined();
  });
});

describe("loading the Windows Store module", () => {
  it.each(["darwin", "linux"] as const)("does not touch the disk on %s", async (platform) => {
    const load = vi.fn();
    expect(loadWindowsStoreBinding({ ...(await packagedLocation()), platform }, load)).toEqual({
      status: "not-available",
      reason: "unsupported-platform",
    });
    expect(load).not.toHaveBeenCalled();
  });

  it("reports a missing file instead of throwing", async () => {
    expect(loadWindowsStoreBinding(await packagedLocation())).toEqual({
      status: "not-available",
      reason: "missing",
    });
  });

  it("reports a broken file instead of throwing", async () => {
    const location = await packagedLocation();
    const path = join(location.resourcesPath, "app.asar.unpacked", WINDOWS_STORE_BINDING_ASAR_PATH);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, "not a native module");
    expect(loadWindowsStoreBinding(location)).toEqual({
      status: "not-available",
      reason: "load-failed",
    });
  });

  it("reports a module without every Store call", async () => {
    const { native } = fakeNative();
    const { cancel: _cancel, ...incomplete } = native;
    for (const exports of [undefined, null, {}, incomplete]) {
      expect(loadWindowsStoreBinding(await packagedLocation(), () => exports)).toEqual({
        status: "not-available",
        reason: "invalid",
      });
    }
  });
});

describe("Windows Store calls", () => {
  it("returns the package version that Windows gives, with Windows' own list", async () => {
    const { native, emit } = fakeNative();
    const handle = {};
    const call = (await openStore(native)).getUpdates(ownerWindow);
    const pack = {
      packageFamilyName: "Synthetic.App_0a1b2c3d4e5f6",
      packageVersion: "1.2.3.0",
      mandatory: false,
    };
    emit({ type: "completed", value: { packages: [pack], handle } });
    const answer = await call.answer;
    expect(answer).toEqual({ status: "completed", value: { packages: [pack], handle } });
    expect(answer.status === "completed" && answer.value.handle).toBe(handle);
    expect(native.getUpdates).toHaveBeenCalledWith(ownerWindow, expect.any(Function));
  });

  it("returns the silent download permission", async () => {
    const { native, emit } = fakeNative();
    const call = (await openStore(native)).canSilentlyDownload(ownerWindow);
    emit({ type: "completed", value: false });
    await expect(call.answer).resolves.toEqual({ status: "completed", value: false });
  });

  it.each([
    "trySilentDownload",
    "requestDownload",
    "trySilentDownloadAndInstall",
    "requestDownloadAndInstall",
  ] as const)("%s says when Windows has it, then its progress and its end", async (name) => {
    const { native, emit } = fakeNative();
    const updates = { packages: [], handle: {} };
    const onProgress = vi.fn();
    const onStarted = vi.fn();
    const call = (await openStore(native))[name](ownerWindow, updates, onProgress, onStarted);
    expect(onStarted).not.toHaveBeenCalled();
    emit({ type: "started" });
    expect(onStarted).toHaveBeenCalledOnce();
    emit({ type: "progress", value: { ...nativeStatus, state: 1 } });
    emit({ type: "progress", value: { ...nativeStatus, state: 99 } });
    emit({ type: "progress", value: "malformed" });
    emit({
      type: "completed",
      value: { overallState: 4, packages: [{ ...nativeStatus, state: 4 }] },
    });
    await expect(call.answer).resolves.toEqual({
      status: "completed",
      value: { overallState: "canceled", packages: [{ ...nativeStatus, state: "canceled" }] },
    });
    expect(onProgress.mock.calls).toEqual([
      [{ ...nativeStatus, state: "downloading" }],
      [{ ...nativeStatus, state: "unknown" }],
    ]);
    expect(native[name]).toHaveBeenCalledWith(ownerWindow, updates.handle, expect.any(Function));
  });

  it.each([
    [
      "a failed and a canceled package under a completed call",
      [
        { ...nativeStatus, state: 5 },
        { ...nativeStatus, state: 4 },
      ],
      [
        { ...nativeStatus, state: "other-error" },
        { ...nativeStatus, state: "canceled" },
      ],
    ],
    ["no package", [], []],
  ])("passes on the overall state with %s", async (_label, packages, expected) => {
    const { native, emit } = fakeNative();
    const updates = { packages: [], handle: {} };
    const call = (await openStore(native)).trySilentDownload(ownerWindow, updates);
    emit({ type: "completed", value: { overallState: 3, packages } });
    await expect(call.answer).resolves.toEqual({
      status: "completed",
      value: { overallState: "completed", packages: expected },
    });
  });

  it.each([
    ["only an overall state", 3],
    ["no overall state", { packages: [] }],
    ["no package list", { overallState: 3 }],
    ["a malformed package", { overallState: 3, packages: [{ ...nativeStatus, state: 3 }, {}] }],
  ])("answers an ended download with %s as a failure", async (_label, value) => {
    const { native, emit } = fakeNative();
    const updates = { packages: [], handle: {} };
    const call = (await openStore(native)).trySilentDownload(ownerWindow, updates);
    emit({ type: "completed", value });
    await expect(call.answer).resolves.toEqual({ status: "failed", hresult: E_UNEXPECTED });
  });

  it("returns a Windows error as its HRESULT", async () => {
    const { native, emit } = fakeNative();
    const call = (await openStore(native)).getUpdates(ownerWindow);
    emit({ type: "failed", hresult: 0x803fb112 });
    await expect(call.answer).resolves.toEqual({ status: "failed", hresult: 0x803fb112 });
    expect(formatHresult(0x803fb112)).toBe("0x803FB112");
    expect(formatHresult(5)).toBe("0x00000005");
  });

  it("says when Windows has the update question, before the answer", async () => {
    const { native, emit } = fakeNative();
    const onStarted = vi.fn();
    const call = (await openStore(native)).getUpdates(ownerWindow, onStarted);
    expect(onStarted).not.toHaveBeenCalled();
    emit({ type: "started" });
    expect(onStarted).toHaveBeenCalledOnce();
    emit({ type: "completed", value: { packages: [], handle: undefined } });
    await expect(call.answer).resolves.toMatchObject({ status: "completed" });
  });

  it("cancels exactly the running Windows call and waits for Windows to end it", async () => {
    const { native, emit } = fakeNative();
    const store = await openStore(native);
    store.canSilentlyDownload(ownerWindow);
    const call = store.getUpdates(ownerWindow);
    expect(call.cancel()).toEqual({ status: "completed", value: "asked-windows" });
    expect(native.cancel).toHaveBeenCalledExactlyOnceWith(native.getUpdates.mock.results[0]?.value);
    emit({ type: "canceled" });
    await expect(call.answer).resolves.toEqual({ status: "canceled" });
  });

  it.each([
    ["Windows was not asked", 1, { status: "completed", value: "ended-without-windows" }],
    ["Windows refused", 0x80004005, { status: "failed", hresult: 0x80004005 }],
    ["the module gave no answer", undefined, { status: "failed", hresult: E_UNEXPECTED }],
  ])("says after a cancel that %s", async (_label, given, expected) => {
    const { native } = fakeNative();
    native.cancel.mockReturnValueOnce(given);
    const call = (await openStore(native)).getUpdates(ownerWindow);
    expect(call.cancel()).toEqual(expected);
  });

  it.each([
    ["no object", 7],
    ["an unknown type", { type: "surprise" }],
    ["no list", { type: "completed", value: {} }],
    ["a malformed package", { type: "completed", value: { packages: [{}], handle: {} } }],
    ["a malformed error", { type: "failed", hresult: "0x80004005" }],
  ])("answers a malformed event with %s as a failure", async (_label, event) => {
    const { native, emit } = fakeNative();
    const call = (await openStore(native)).getUpdates(ownerWindow);
    emit(event);
    await expect(call.answer).resolves.toEqual({ status: "failed", hresult: E_UNEXPECTED });
  });

  it("answers a call that never started as a failure", async () => {
    const { native } = fakeNative();
    const store = await openStore({
      ...native,
      getUpdates: () => undefined,
      canSilentlyDownload: () => {
        throw new Error("synthetic native failure");
      },
    });
    const calls = [store.getUpdates(ownerWindow), store.canSilentlyDownload(ownerWindow)];
    for (const call of calls) {
      expect(call.cancel()).toEqual({ status: "completed", value: "ended-without-windows" });
      await expect(call.answer).resolves.toEqual({ status: "failed", hresult: E_UNEXPECTED });
    }
    expect(native.cancel).not.toHaveBeenCalled();
  });

  it("registers and removes the restart, and returns a refusal as its HRESULT", async () => {
    const { native } = fakeNative();
    const store = await openStore(native);
    expect(store.registerRestart("--after-update")).toEqual({
      status: "completed",
      value: undefined,
    });
    expect(native.registerRestart).toHaveBeenCalledWith("--after-update");
    native.registerRestart.mockReturnValueOnce(0x80070057);
    expect(store.registerRestart("too long")).toEqual({ status: "failed", hresult: 0x80070057 });
    native.unregisterRestart.mockReturnValueOnce(undefined);
    expect(store.unregisterRestart()).toEqual({ status: "failed", hresult: E_UNEXPECTED });
  });

  it.each([
    ["the flags", { type: "completed", value: 11 }, { status: "completed", value: 11 }],
    [
      "a Windows error",
      { type: "failed", hresult: 0x80070490 },
      { status: "failed", hresult: 0x80070490 },
    ],
    [
      "malformed flags",
      { type: "completed", value: "11" },
      { status: "failed", hresult: E_UNEXPECTED },
    ],
    ["nothing", undefined, { status: "failed", hresult: E_UNEXPECTED }],
  ])("reads the restart flags back from %s", async (_label, given, expected) => {
    const { native } = fakeNative();
    native.getRestartFlags.mockReturnValueOnce(given);
    expect((await openStore(native)).getRestartFlags()).toEqual(expected);
  });
});
