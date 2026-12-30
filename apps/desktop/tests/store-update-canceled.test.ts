import { describe, expect, it, vi } from "vitest";
import { createStoreUpdates } from "../src/main/store-update-adapter.js";
import { createStoreUpdateController } from "../src/main/store-update-controller.js";
import type {
  WindowsStore,
  WindowsStoreAnswer,
  WindowsStoreProgress,
} from "../src/main/windows-store-binding.js";
import {
  createFakeClock,
  createFakeRecord,
  HOUR,
  MINUTE,
  settle,
} from "./helpers/fake-store-updates.js";

const DONE = { overallState: "completed", packages: [] };
const DOWNLOADING: WindowsStoreProgress = {
  packageFamilyName: "Synthetic.App_0a1b2c3d4e5f6",
  packageBytes: 300,
  downloadedBytes: 1,
  packageProgress: 0,
  totalProgress: 0,
  state: "downloading",
};

function createFakeWindows() {
  const calls: {
    readonly name: string;
    end(answer: WindowsStoreAnswer<unknown>): Promise<void>;
    report(progress: WindowsStoreProgress): void;
  }[] = [];
  const canceled: string[] = [];
  const start =
    (name: string) =>
    (...args: readonly unknown[]) => {
      let resolve: (answer: never) => void = () => undefined;
      const answer = new Promise<never>((settleAnswer) => (resolve = settleAnswer));
      const end = async (given: WindowsStoreAnswer<unknown>): Promise<void> => {
        resolve(given as never);
        await settle();
      };
      const report = args[2] as ((progress: WindowsStoreProgress) => void) | undefined;
      calls.push({ name, end, report: (progress) => report?.(progress) });
      return {
        answer,
        cancel() {
          canceled.push(name);
          void end({ status: "canceled" });
          return { status: "completed", value: "asked-windows" } as const;
        },
      };
    };
  const store: WindowsStore = {
    getUpdates: start("list"),
    canSilentlyDownload: start("silent-allowed"),
    trySilentDownload: start("download-silent"),
    requestDownload: start("download-window"),
    trySilentDownloadAndInstall: start("install-silent"),
    requestDownloadAndInstall: start("install-window"),
    registerRestart: () => ({ status: "completed", value: undefined }),
    unregisterRestart: () => ({ status: "completed", value: undefined }),
    getRestartFlags: () => ({ status: "completed", value: 11 }),
  };
  const call = (name: string) => {
    const last = calls.at(-1);
    if (last?.name !== name) throw new Error(`expected ${name}, the last call is ${last?.name}`);
    return last;
  };
  return {
    store,
    canceled,
    call,
    answer: (name: string, value: unknown) => call(name).end({ status: "completed", value }),
    names: () => calls.map((entry) => entry.name),
  };
}

const LISTED = {
  packages: [
    {
      packageFamilyName: "Synthetic.App_0a1b2c3d4e5f6",
      packageVersion: "0.18.0.0",
      mandatory: false,
    },
  ],
  handle: "list",
};

async function openApp(silentAllowed: boolean) {
  const windows = createFakeWindows();
  const { clock, advance } = createFakeClock();
  const disk = createFakeRecord();
  const controller = createStoreUpdateController({
    store: createStoreUpdates({
      store: windows.store,
      ownerWindow: () => Buffer.alloc(8, 7),
      currentVersion: "0.18.0",
      log: () => undefined,
    }),
    record: disk.record,
    clock,
    showWindow: () => undefined,
    requestQuit: () => undefined,
  });
  await controller.start();
  await advance(MINUTE);
  await windows.answer("list", LISTED);
  await windows.answer("silent-allowed", silentAllowed);
  return { windows, controller, disk, advance };
}

async function openDownload(silent: boolean) {
  const app = await openApp(silent);
  if (silent) return app;
  app.controller.download?.();
  await app.windows.answer("list", LISTED);
  return app;
}

async function openInstall(silent: boolean) {
  const app = await openDownload(silent);
  await app.windows.answer(silent ? "download-silent" : "download-window", DONE);
  app.controller.restart();
  await app.windows.answer("list", LISTED);
  await app.windows.answer("silent-allowed", silent);
  if (silent) await app.windows.answer("download-silent", DONE);
  app.controller.close();
  const reopen = vi.fn();
  expect(app.controller.completeInstallAfterDrain(() => undefined, reopen)).toBe("started");
  return { ...app, reopen };
}

describe("a download that ends as canceled", () => {
  it.each([
    ["before it starts", false],
    ["while it runs", true],
  ])("is a no when Windows ends its window call %s", async (_name, runs) => {
    const { windows, controller } = await openDownload(false);
    if (runs) windows.call("download-window").report(DOWNLOADING);
    await windows.call("download-window").end({ status: "canceled" });
    expect(windows.canceled).toEqual([]);
    expect(controller.state()).toEqual({ status: "available" });
  });

  it("is a failure when the app canceled it at a time limit", async () => {
    const { windows, controller, advance } = await openDownload(false);
    windows.call("download-window").report(DOWNLOADING);
    await advance(2 * MINUTE);
    expect(windows.canceled).toEqual(["download-window"]);
    expect(controller.state()).toEqual({ status: "available", notice: "download-failed" });
  });

  it("is a failure without a window, so no silent download follows", async () => {
    const { windows, controller, advance } = await openDownload(true);
    await windows.call("download-silent").end({ status: "canceled" });
    expect(controller.state()).toEqual({ status: "available" });
    await advance(6 * HOUR);
    await windows.answer("list", LISTED);
    expect(windows.names().slice(-2)).toEqual(["download-silent", "list"]);
  });
});

describe("a window call that ends as failed", () => {
  const FAILED = { status: "failed", hresult: 0x80004005 } as const;

  it.each([
    ["before it starts", false],
    ["while it runs", true],
  ])("is no no for a download that ends %s", async (_name, runs) => {
    const { windows, controller } = await openDownload(false);
    if (runs) windows.call("download-window").report(DOWNLOADING);
    await windows.call("download-window").end(FAILED);
    expect(windows.canceled).toEqual([]);
    expect(controller.state()).toEqual({ status: "available", notice: "download-failed" });
  });

  it("is no no for an install, and the app opens again", async () => {
    const { windows, disk, reopen } = await openInstall(false);
    await windows.call("install-window").end(FAILED);
    expect(windows.canceled).toEqual([]);
    expect(reopen).toHaveBeenCalledOnce();
    expect(disk.kept()).toEqual({ downloaded: true, install: "failed" });
  });
});

describe("an install that ends as canceled", () => {
  it.each([
    ["a no when Windows ends its window call", false, "declined"],
    ["a failure without a window", true, "failed"],
  ] as const)("is %s, and the app opens again", async (_name, silent, install) => {
    const { windows, disk, reopen } = await openInstall(silent);
    await windows.call(silent ? "install-silent" : "install-window").end({ status: "canceled" });
    expect(windows.canceled).toEqual([]);
    expect(reopen).toHaveBeenCalledOnce();
    expect(disk.kept()).toEqual({ downloaded: true, install });
  });

  it("is a failure when the app canceled it at the time limit", async () => {
    const { windows, disk, advance, reopen } = await openInstall(false);
    await advance(10 * MINUTE);
    expect(windows.canceled).toEqual(["install-window"]);
    expect(reopen).toHaveBeenCalledOnce();
    expect(disk.kept()).toEqual({ downloaded: false, install: "limit" });
  });
});
