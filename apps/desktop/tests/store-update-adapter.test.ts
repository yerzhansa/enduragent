import { describe, expect, it, vi } from "vitest";
import {
  createStoreUpdates,
  type StoreProgress,
  type StoreUpdate,
} from "../src/main/store-update-adapter.js";
import {
  loadWindowsStoreBinding,
  WINDOWS_STORE_UPDATE_STATES,
  type WindowsStoreUpdateState,
} from "../src/main/windows-store-binding.js";

type Listener = (event: unknown) => void;

const ownerWindow = Buffer.alloc(8, 7);
const update: StoreUpdate = { kind: "update", handle: { packages: [], handle: { list: 1 } } };

function code(state: WindowsStoreUpdateState): number {
  return state === "unknown" ? 99 : WINDOWS_STORE_UPDATE_STATES.indexOf(state);
}

function status(state: WindowsStoreUpdateState, downloadedBytes = 0, packageBytes = 0) {
  return {
    packageFamilyName: "Synthetic.App_0a1b2c3d4e5f6",
    packageBytes,
    downloadedBytes,
    packageProgress: 0,
    totalProgress: 0,
    state: code(state),
  };
}

function listed(...versions: readonly string[]) {
  return {
    type: "completed",
    value: {
      packages: versions.map((packageVersion) => ({
        packageFamilyName: "Synthetic.App_0a1b2c3d4e5f6",
        packageVersion,
        mandatory: false,
      })),
      handle: { list: 1 },
    },
  };
}

function ended(
  overallState: WindowsStoreUpdateState,
  ...packages: readonly WindowsStoreUpdateState[]
) {
  return {
    type: "completed",
    value: {
      overallState: code(overallState),
      packages: packages.map((state) => status(state)),
    },
  };
}

function setup(options: { readonly owner?: () => Buffer | undefined } = {}) {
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
  const loaded = loadWindowsStoreBinding(
    {
      platform: "win32",
      packaged: true,
      resourcesPath: import.meta.dirname,
      applicationPath: import.meta.dirname,
    },
    () => native,
  );
  if (loaded.status !== "available") throw new Error(`store was ${loaded.reason}`);
  const log = vi.fn();
  const store = createStoreUpdates({
    store: loaded.store,
    ownerWindow: options.owner ?? (() => ownerWindow),
    currentVersion: "0.17.0",
    log,
  });
  return { store, native, log, emit: (event: unknown): void => listeners.at(-1)?.(event) };
}

async function stillOpen(answer: Promise<unknown>): Promise<boolean> {
  const open = Symbol("open");
  await new Promise((resolve) => setImmediate(resolve));
  return (await Promise.race([answer, Promise.resolve(open)])) === open;
}

describe("the list of the Store", () => {
  it("asks with the main window as the owner", async () => {
    const { store, native, emit } = setup();
    const call = store.list();
    emit(listed());
    await expect(call.answer).resolves.toEqual({ kind: "empty" });
    expect(native.getUpdates).toHaveBeenCalledWith(ownerWindow, expect.any(Function));
  });

  it.each([
    ["a higher version", ["0.18.0.0"], "0.18.0"],
    ["the installed version", ["0.17.0.0"], undefined],
    ["a lower version", ["0.6.0.0"], undefined],
    ["a version with a fourth number", ["0.18.0.7"], undefined],
    ["three numbers", ["0.18.0"], undefined],
    ["no number", [""], undefined],
    ["two packages", ["0.18.0.0", "3.0.0.0"], undefined],
  ])(
    "counts %s as an update and gives a version only if it is higher",
    async (_name, given, version) => {
      const { store, emit } = setup();
      const call = store.list();
      emit(listed(...given));
      const answer = await call.answer;
      expect(answer.kind).toBe("update");
      expect(answer.kind === "update" && answer.version).toBe(version);
      expect(Object.hasOwn(answer, "version")).toBe(version !== undefined);
    },
  );

  it.each([
    ["no package identity", { type: "failed", hresult: 0x803f6101 }, "no-store"],
    ["file not found", { type: "failed", hresult: 0x80070002 }, "failed"],
    ["any other error", { type: "failed", hresult: 0x80004005 }, "failed"],
    ["a canceled question", { type: "canceled" }, "failed"],
    ["nonsense", { type: "surprise" }, "failed"],
  ])("reads %s", async (_name, event, kind) => {
    const { store, emit } = setup();
    const call = store.list();
    emit(event);
    await expect(call.answer).resolves.toEqual({ kind });
  });

  it.each([
    ["there is no window", () => undefined],
    [
      "the window is gone",
      () => {
        throw new TypeError("Object has been destroyed");
      },
    ],
  ])("is a failed question and does not reach Windows when %s", async (_name, owner) => {
    const { store, native } = setup({ owner });
    const calls = [
      store.list(),
      store.silentAllowed(),
      store.download(update, "silent", vi.fn()),
      store.install(update, "window"),
    ];
    calls.forEach((call) => call.giveUp("cancel"));
    await expect(Promise.all(calls.map((call) => call.answer))).resolves.toEqual([
      { kind: "failed" },
      "failed",
      "failed",
      "failed",
    ]);
    expect(native.getUpdates).not.toHaveBeenCalled();
    expect(native.requestDownloadAndInstall).not.toHaveBeenCalled();
    expect(native.cancel).not.toHaveBeenCalled();
  });

  it("passes on if Windows allows silent downloads", async () => {
    for (const [event, expected] of [
      [{ type: "completed", value: true }, true],
      [{ type: "completed", value: false }, false],
      [{ type: "failed", hresult: 0x80004005 }, "failed"],
    ] as const) {
      const { store, emit } = setup();
      const call = store.silentAllowed();
      emit(event);
      await expect(call.answer).resolves.toBe(expected);
    }
  });
});

describe("the end of a Store download or install", () => {
  it.each([
    ["download", "silent", "trySilentDownload"],
    ["download", "window", "requestDownload"],
    ["install", "silent", "trySilentDownloadAndInstall"],
    ["install", "window", "requestDownloadAndInstall"],
  ] as const)("a %s in %s style uses %s with the list of Windows", (kind, how, name) => {
    const { store, native } = setup();
    if (kind === "download") store.download(update, how, vi.fn());
    else store.install(update, how);
    expect(native[name]).toHaveBeenCalledWith(ownerWindow, { list: 1 }, expect.any(Function));
  });

  it.each(["download", "install"] as const)(
    "a %s is done only when the call and each package say Completed",
    async (kind) => {
      for (const [event, expected] of [
        [ended("completed", "completed"), "done"],
        [ended("completed", "completed", "completed"), "done"],
        [ended("completed", "other-error"), "failed"],
        [ended("completed", "completed", "other-error"), "failed"],
        [ended("completed", "other-error", "completed"), "failed"],
        [ended("completed", "canceled"), "failed"],
        [ended("completed", "unknown"), "failed"],
        [ended("other-error", "completed"), "failed"],
        [ended("other-error"), "failed"],
        [ended("low-battery", "low-battery"), "failed"],
        [ended("wifi-required", "wifi-required"), "failed"],
        [ended("pending"), "failed"],
        [{ type: "failed", hresult: 0x80004005 }, "failed"],
        [{ type: "canceled" }, "failed"],
      ] as const) {
        const { store, emit } = setup();
        const call =
          kind === "download"
            ? store.download(update, "silent", vi.fn())
            : store.install(update, "silent");
        emit(event);
        await expect(call.answer).resolves.toBe(expected);
      }
    },
  );

  it.each(["silent", "window"] as const)(
    "Completed without packages is done for a download and a failure for an install in %s style",
    async (how) => {
      const download = setup();
      const downloading = download.store.download(update, how, vi.fn());
      download.emit(ended("completed"));
      await expect(downloading.answer).resolves.toBe("done");

      const install = setup();
      const installing = install.store.install(update, how);
      install.emit(ended("completed"));
      await expect(installing.answer).resolves.toBe("failed");
    },
  );

  it.each([
    ["the state Canceled", ended("canceled", "canceled")],
    ["the state Canceled without packages", ended("canceled")],
    ["a call that Windows ends as canceled", { type: "canceled" }],
  ])("%s is a no only after a Windows window", async (_name, event) => {
    for (const [how, expected] of [
      ["window", "declined"],
      ["silent", "failed"],
    ] as const) {
      const download = setup();
      const downloading = download.store.download(update, how, vi.fn());
      download.emit(event);
      await expect(downloading.answer).resolves.toBe(expected);

      const install = setup();
      const installing = install.store.install(update, how);
      install.emit(event);
      await expect(installing.answer).resolves.toBe(expected);
    }
  });

  it("a window call that the app canceled is no no when Windows ends it as canceled", async () => {
    for (const kind of ["download", "install"] as const) {
      const { store, native, emit } = setup();
      const call =
        kind === "download"
          ? store.download(update, "window", vi.fn())
          : store.install(update, "window");
      call.giveUp("cancel");
      expect(native.cancel).toHaveBeenCalledOnce();
      emit({ type: "canceled" });
      expect(await stillOpen(call.answer)).toBe(true);
    }
  });
});

describe("the progress of a Store download", () => {
  it.each([
    ["pending", 0, "waiting"],
    ["pending", 512, "downloading"],
    ["downloading", 0, "downloading"],
    ["deploying", 0, "deploying"],
    ["wifi-required", 0, "waiting"],
    ["unknown", 512, "downloading"],
    ["completed", 512, "waiting"],
    ["canceled", 0, "waiting"],
    ["other-error", 512, "waiting"],
  ] as const)("reads %s with %d bytes as %s", (state, bytes, step) => {
    const { store, emit } = setup();
    const onProgress = vi.fn<(progress: StoreProgress) => void>();
    store.download(update, "window", onProgress);
    emit({ type: "progress", value: status(state, bytes, 1_024) });
    expect(onProgress).toHaveBeenCalledExactlyOnceWith({
      packageName: "Synthetic.App_0a1b2c3d4e5f6",
      state,
      step,
      downloadedBytes: bytes,
      packageBytes: 1_024,
      packageProgress: 0,
      totalProgress: 0,
    });
  });

  it.each([
    ["before `started`", ["progress", "started"]],
    ["without any `started`", ["progress"]],
    ["after `started`", ["started", "progress"]],
  ])("passes a report on when it comes %s", async (_name, order) => {
    const { store, emit } = setup();
    const onProgress = vi.fn<(progress: StoreProgress) => void>();
    const call = store.download(update, "window", onProgress);
    for (const type of order) emit({ type, value: status("downloading", 1, 2) });
    expect(onProgress).toHaveBeenCalledOnce();
    emit(ended("completed", "completed"));
    await expect(call.answer).resolves.toBe("done");
  });
});

describe("giving up a Store call", () => {
  it.each([
    ["Windows was asked, and the call ends as completed", 0, ended("completed", "completed")],
    ["Windows was asked, and the call ends as failed", 0, { type: "failed", hresult: 0x80004005 }],
    ["Windows was asked, and the call ends as canceled", 0, { type: "canceled" }],
    ["Windows had already ended it as completed", 1, ended("completed", "completed")],
    ["the cancel itself failed", 0x80004005, ended("completed", "completed")],
  ])("never answers after a cancel when %s", async (_name, canceled, event) => {
    const { store, native, emit } = setup();
    native.cancel.mockReturnValueOnce(canceled);
    const call = store.download(update, "silent", vi.fn());
    call.giveUp("cancel");
    call.giveUp("cancel");
    expect(native.cancel).toHaveBeenCalledOnce();
    expect(await stillOpen(call.answer)).toBe(true);
    emit(event);
    expect(await stillOpen(call.answer)).toBe(true);
  });

  it("leaves the permission window alone and ignores its later answer", async () => {
    const { store, native, emit } = setup();
    const call = store.download(update, "window", vi.fn());
    call.giveUp("leave");
    expect(native.cancel).not.toHaveBeenCalled();
    emit(ended("completed", "completed"));
    expect(await stillOpen(call.answer)).toBe(true);
  });

  it("does not cancel a call that has answered, and survives a cancel that throws", async () => {
    const answered = setup();
    const call = answered.store.list();
    answered.emit(listed());
    await call.answer;
    call.giveUp("cancel");
    expect(answered.native.cancel).not.toHaveBeenCalled();

    const broken = setup();
    broken.native.cancel.mockImplementationOnce(() => {
      throw new Error("synthetic native failure");
    });
    const running = broken.store.list();
    expect(() => running.giveUp("cancel")).not.toThrow();
    expect(broken.log).toHaveBeenCalledWith("desktop-store-update list cancel-failed");
  });
});

describe("the restart registration", () => {
  it("says if Windows accepted it", () => {
    const { store, native } = setup();
    expect(store.registerRestart()).toBe(true);
    expect(native.registerRestart).toHaveBeenCalledWith("");
    native.registerRestart.mockReturnValueOnce(0x80004005);
    expect(store.registerRestart()).toBe(false);
    native.registerRestart.mockImplementationOnce(() => {
      throw new Error("synthetic native failure");
    });
    expect(store.registerRestart()).toBe(false);
  });
});
