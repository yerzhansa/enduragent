import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openStoreUpdates } from "../src/main/store-updates.js";
import { WINDOWS_STORE_UPDATES } from "../src/main/update-eligibility.js";
import type { WindowsStore } from "../src/main/windows-store-binding.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "store-updates-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ version: "0.18.0", enduragentDesktopRelease: true }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

function setup(options: Partial<Parameters<typeof openStoreUpdates>[1]> = {}, packaged = true) {
  const pending = () => ({ answer: new Promise<never>(() => undefined), cancel: vi.fn() });
  const store = {
    getUpdates: vi.fn(pending),
    canSilentlyDownload: vi.fn(pending),
    trySilentDownload: vi.fn(pending),
    requestDownload: vi.fn(pending),
    trySilentDownloadAndInstall: vi.fn(pending),
    requestDownloadAndInstall: vi.fn(pending),
    registerRestart: vi.fn(() => ({ status: "completed", value: undefined })),
  } as unknown as WindowsStore;
  const loadBinding = vi.fn(() => ({ status: "available", store }) as const);
  const window = {
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    getNativeWindowHandle: vi.fn(() => Buffer.alloc(8, 3)),
  };
  const app = {
    isPackaged: packaged,
    getAppPath: () => root,
    getVersion: () => "0.18.0",
    quit: vi.fn(),
  };
  const open = () =>
    openStoreUpdates(app, {
      securitySmokeMode: false,
      root: join(root, "preferences"),
      mainWindow: () => window,
      switchedOn: true,
      storeInstall: true,
      platform: "win32",
      resourcesPath: root,
      loadBinding,
      log: vi.fn(),
      ...options,
    });
  return { open, app, store, loadBinding, window };
}

describe("the switch of the Windows Store updates", () => {
  it("is off, so the app makes no controller, loads no module and asks nothing", () => {
    expect(WINDOWS_STORE_UPDATES).toBe(false);
    const subject = setup({ switchedOn: undefined });
    expect(subject.open()).toBeUndefined();
    expect(subject.loadBinding).not.toHaveBeenCalled();
    expect(readdirSync(root)).toEqual(["package.json"]);
  });

  it.each([
    ["another install than from the Store", { storeInstall: false }, true],
    ["a smoke run", { securitySmokeMode: true }, true],
    ["a build that is no release", {}, false],
  ])("loads no module in %s", (_name, options, packaged) => {
    const subject = setup(options, packaged);
    expect(subject.open()).toBeUndefined();
    expect(subject.loadBinding).not.toHaveBeenCalled();
  });

  it("leaves the update text of today when the module is missing", () => {
    const loadBinding = vi.fn(() => ({ status: "not-available", reason: "missing" }) as const);
    const log = vi.fn();
    const subject = setup({ loadBinding, log });
    expect(subject.open()).toBeUndefined();
    expect(loadBinding).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith("desktop-store-update module-missing");
  });
});

describe("the main window during a Store install", () => {
  it("is held by the controller of the Store updates", () => {
    const source = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    const start = source.indexOf("residency = createDesktopResidency({");
    const wiring = source.slice(start, source.indexOf("\n    });", start));
    expect(wiring).toContain("holdMainWindow: storeUpdates?.isInstallRequested,");
  });

  it("can still load its page after a reload, because the shutdown keeps what the page needs", () => {
    const source = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    const start = source.indexOf("const shutdown = (): Promise<void> => {");
    const shutdown = source.slice(start, source.indexOf("\n  };", start)).replace(/\s+/gu, " ");
    expect(shutdown).toContain("const installs = storeUpdates?.isInstallRequested?.() === true;");
    expect(shutdown).toContain("if (!installs) connectionIpc?.dispose();");
    expect(shutdown).toContain("if (protocolInstalled && !installs) {");
  });
});

describe("the updates of a Store install", () => {
  it("load the module of the package and ask with the main window as the owner", async () => {
    vi.useFakeTimers();
    const subject = setup();
    const updates = subject.open();
    expect(subject.loadBinding).toHaveBeenCalledExactlyOnceWith({
      platform: "win32",
      packaged: true,
      resourcesPath: root,
      applicationPath: root,
    });
    expect(updates?.state()).toEqual({ status: "idle" });
    await updates?.start();
    expect(subject.store.registerRestart).toHaveBeenCalledOnce();
    expect(subject.store.getUpdates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(subject.store.getUpdates).toHaveBeenCalledExactlyOnceWith(Buffer.alloc(8, 3));
    updates?.close();
  });

  it.each([true, false])(
    "restart with a shown window and a record on disk, minimized: %s",
    async (minimized) => {
      vi.useFakeTimers();
      const subject = setup();
      subject.window.isMinimized.mockReturnValue(minimized);
      const answered = (value: unknown) => ({
        answer: Promise.resolve({ status: "completed", value } as never),
        cancel: vi.fn(),
      });
      const packages = [{ packageFamilyName: "a", packageVersion: "0.19.0.0", mandatory: false }];
      vi.mocked(subject.store.getUpdates).mockImplementation(() =>
        answered({ packages, handle: "list" }),
      );
      vi.mocked(subject.store.canSilentlyDownload).mockImplementation(() => answered(false));
      vi.mocked(subject.store.requestDownload).mockImplementation(() =>
        answered({ overallState: "completed", packages: [] }),
      );
      const updates = subject.open();
      await updates?.start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(updates?.state()).toEqual({ status: "available", version: "0.19.0" });
      updates?.download?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(updates?.state()).toEqual({
        status: "downloaded",
        version: "0.19.0",
        store: true,
      });
      expect(subject.app.quit).not.toHaveBeenCalled();
      updates?.restart();
      await vi.advanceTimersByTimeAsync(0);
      expect(updates?.state()).toEqual({
        status: "installing",
        version: "0.19.0",
        installCall: "window",
      });
      expect(subject.window.restore).toHaveBeenCalledTimes(minimized ? 1 : 0);
      expect(subject.window.show).toHaveBeenCalledOnce();
      expect(subject.app.quit).toHaveBeenCalledOnce();
      const file = JSON.parse(
        readFileSync(join(root, "preferences", "store-update.json"), "utf8"),
      ) as unknown;
      expect(file).toEqual({ version: "0.18.0", downloaded: true, install: "started" });
      updates?.close();
    },
  );

  it("fail a check when there is no main window", async () => {
    const subject = setup({ mainWindow: () => null });
    const updates = subject.open();
    await expect(updates?.check()).resolves.toEqual({ status: "failed", stage: "check" });
    expect(subject.store.getUpdates).not.toHaveBeenCalled();
    updates?.close();
  });
});
