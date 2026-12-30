import { initializeDesktopLanguage } from "../src/main/language.js";
import { mkdtemp, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class Emitter {
    private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    on(name: string, listener: (...args: unknown[]) => void) {
      const listeners = this.listeners.get(name) ?? new Set();
      listeners.add(listener);
      this.listeners.set(name, listeners);
      return this;
    }
    async emit(name: string, ...args: unknown[]) {
      await Promise.all([...(this.listeners.get(name) ?? [])].map((listener) => listener(...args)));
    }
    removeAllListeners() {
      this.listeners.clear();
      return this;
    }
    listenerCount(name: string) {
      return this.listeners.get(name)?.size ?? 0;
    }
  }
  const order: string[] = [];
  const image = {
    isEmpty: vi.fn(() => false),
    setTemplateImage: vi.fn(() => order.push("template")),
  };
  class FakeTray extends Emitter {
    static instances: FakeTray[] = [];
    readonly setToolTip = vi.fn();
    readonly popUpContextMenu = vi.fn();
    readonly getBounds = vi.fn(() => ({ x: 10, y: 10, width: 16, height: 16 }));
    readonly destroy = vi.fn(() => order.push("tray-destroy"));
    constructor(readonly constructorImage: unknown) {
      super();
      order.push("tray-create");
      FakeTray.instances.push(this);
    }
  }
  const app = Object.assign(new Emitter(), {
    requestSingleInstanceLock: vi.fn(() => true),
    exit: vi.fn(),
    whenReady: vi.fn(async () => {}),
    quit: vi.fn(),
    setAppUserModelId: vi.fn(),
    setPath: vi.fn(),
    getLoginItemSettings: vi.fn(),
    setLoginItemSettings: vi.fn(),
    getVersion: vi.fn(() => "0.0.1"),
    getPath: vi.fn(() => "/synthetic/user-data"),
    getAppPath: vi.fn(() => "/synthetic/app"),
    commandLine: { getSwitchValue: vi.fn(() => ""), appendSwitch: vi.fn() },
  });
  return {
    Emitter,
    order,
    image,
    FakeTray,
    buildFromTemplate: vi.fn((template) => ({ template })),
    app,
    BrowserWindow: vi.fn(),
    supervisor: vi.fn(),
    registerDesktopScheme: vi.fn(),
    crashReporter: { start: vi.fn() },
  };
});

vi.mock("electron", () => ({
  app: mocks.app,
  crashReporter: mocks.crashReporter,
  BrowserWindow: mocks.BrowserWindow,
  Menu: { buildFromTemplate: mocks.buildFromTemplate },
  Tray: mocks.FakeTray,
  nativeImage: { createFromPath: vi.fn(() => mocks.image) },
  dialog: {},
  ipcMain: { handle: vi.fn(), on: vi.fn(), removeHandler: vi.fn(), removeListener: vi.fn() },
  safeStorage: {},
  session: { defaultSession: { protocol: { unhandle: vi.fn() } } },
  utilityProcess: { fork: vi.fn() },
}));

vi.mock("../src/main/security.js", () => ({
  registerDesktopScheme: mocks.registerDesktopScheme,
  desktopWindowOptions: vi.fn(),
  hardenDesktopWindow: vi.fn(),
  installDesktopProtocol: vi.fn(),
  isTrustedConnectionRequest: vi.fn(),
  rendererOutputRoot: vi.fn(),
}));

vi.mock("../src/main/supervisor.js", () => ({
  DesktopDaemonSupervisor: mocks.supervisor,
  isUtilityTerminalFrame: vi.fn(),
}));

vi.mock("../src/main/credential-vault.js", () => ({
  CREDENTIAL_DIRECTORY_NAME: "credentials",
  createCredentialVault: vi.fn(),
}));

vi.mock("../src/main/onboarding-ipc.js", () => ({
  registerOnboardingIpc: vi.fn(),
  runtimeConfigurationForCredential: vi.fn(),
}));

vi.mock("@enduragent/coach-client", () => ({ connectCoachClient: vi.fn() }));

import { createDesktopResidency, desktopTrayIconPath } from "../src/main/residency.js";
import {
  BACKGROUND_AT_LOGIN_PREFERENCE_FILE_NAME,
  createBackgroundAtLoginPreferenceStore,
  LOGIN_ITEM_PREFERENCE_FILE_MODE,
  shouldStartInBackgroundAtLogin,
  WINDOWS_BACKGROUND_AT_LOGIN_ARGUMENT,
  type BackgroundAtLoginPreferenceWriteResult,
} from "../src/main/login-item.js";

const scratchDirectories: string[] = [];

async function scratch(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "enduragent-residency-"));
  scratchDirectories.push(path);
  return path;
}

function deferred<T>() {
  let resolvePromise!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

function loginState(
  status: "not-found" | "not-registered" | "enabled" | "requires-approval" = "not-found",
  openAtLogin = false,
) {
  return { openAtLogin, executableWillLaunchAtLogin: openAtLogin, status };
}

function setup(
  options: {
    readonly platform?: NodeJS.Platform;
    readonly loginItemExecutablePath?: string;
    readonly loginItemAvailable?: boolean;
    readonly holdMainWindow?: () => boolean;
  } = {},
) {
  const events: unknown[] = [];
  const trayItems: string[] = [];
  const reportFailure = vi.fn();
  const browserWindow = Object.assign(new mocks.Emitter(), {
    hide: vi.fn(),
    setMenu: vi.fn(),
    webContents: Object.assign(new mocks.Emitter(), { send: vi.fn() }),
  });
  const mainWindow = {
    current: vi.fn((): unknown => null),
    show: vi.fn(async () => browserWindow),
  };
  const persistLoginPreference = vi.fn<
    (enabled: boolean) => Promise<BackgroundAtLoginPreferenceWriteResult>
  >(async (enabled) => ({ status: "stored", enabled }));
  mocks.app.getLoginItemSettings.mockReturnValue(loginState() as never);
  const residency = createDesktopResidency({
    app: mocks.app as never,
    mainWindow: mainWindow as never,
    trayIconPath: "/synthetic/trayTemplate.png",
    platform: options.platform ?? "darwin",
    loginItemExecutablePath: options.loginItemExecutablePath,
    loginItemAvailable: options.loginItemAvailable,
    holdMainWindow: options.holdMainWindow,
    persistLoginPreference,
    reportFailure,
    observe: (event) => events.push(event),
    onTrayItem: (item) => trayItems.push(item),
  });
  return {
    residency,
    events,
    trayItems,
    reportFailure,
    mainWindow,
    browserWindow,
    persistLoginPreference,
  };
}

beforeEach(() => {
  mocks.order.length = 0;
  mocks.FakeTray.instances.length = 0;
  mocks.image.isEmpty.mockReturnValue(false);
  mocks.image.isEmpty.mockClear();
  mocks.image.setTemplateImage.mockClear();
  mocks.buildFromTemplate.mockClear();
  mocks.app.quit.mockClear();
  mocks.app.getLoginItemSettings.mockReset();
  mocks.app.setLoginItemSettings.mockReset();
});

afterEach(async () => {
  await Promise.all(
    scratchDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

await initializeDesktopLanguage();

describe("desktop residency", () => {
  it("deduplicates start, template-marks before one tray, and opens the native menu on either click", async () => {
    const { residency, events } = setup();
    const first = residency.start();
    const second = residency.start();
    expect(first).toBe(second);
    await Promise.all([first, second]);
    expect(mocks.order.slice(0, 2)).toEqual(["template", "tray-create"]);
    expect(mocks.image.isEmpty).toHaveBeenCalledOnce();
    expect(mocks.FakeTray.instances).toHaveLength(1);
    const tray = mocks.FakeTray.instances[0]!;
    expect(tray.setToolTip).toHaveBeenCalledWith("Enduragent");
    expect(tray.listenerCount("click")).toBe(1);
    expect(tray.listenerCount("right-click")).toBe(1);
    await tray.emit("click");
    await tray.emit("right-click");
    expect(mocks.buildFromTemplate).toHaveBeenCalledTimes(2);
    expect(tray.popUpContextMenu).toHaveBeenCalledTimes(2);
    expect(mocks.app.getLoginItemSettings).toHaveBeenCalledTimes(2);
    expect(mocks.BrowserWindow).not.toHaveBeenCalled();
    expect(events).toContainEqual({ type: "tray-created" });
  });

  it("uses the Windows tray icon as-is and opens the main window on left click", async () => {
    const { residency, mainWindow } = setup({ platform: "win32" });

    await residency.start();
    const tray = mocks.FakeTray.instances[0]!;
    await tray.emit("click");
    await tray.emit("click");

    await vi.waitFor(() => expect(mainWindow.show).toHaveBeenCalledTimes(2));
    expect(mocks.image.setTemplateImage).not.toHaveBeenCalled();
    expect(mocks.buildFromTemplate).not.toHaveBeenCalled();
    expect(tray.listenerCount("right-click")).toBe(1);
  });

  it("hides a Windows main window on close and allows explicit Quit to close it", async () => {
    const { residency, browserWindow } = setup({ platform: "win32" });

    await residency.showMainWindow();
    const closeToTray = { preventDefault: vi.fn() };
    browserWindow.emit("close", closeToTray);
    expect(closeToTray.preventDefault).toHaveBeenCalledOnce();
    expect(browserWindow.hide).toHaveBeenCalledOnce();

    residency.quit();
    const explicitQuit = { preventDefault: vi.fn() };
    browserWindow.emit("close", explicitQuit);
    expect(explicitQuit.preventDefault).not.toHaveBeenCalled();
    expect(browserWindow.hide).toHaveBeenCalledOnce();
    expect(mocks.app.quit).toHaveBeenCalledOnce();
  });

  it("lets no key and no shortcut reach the window during an install", async () => {
    let installs = false;
    const { residency, browserWindow } = setup({
      platform: "win32",
      holdMainWindow: () => installs,
    });
    await residency.showMainWindow();
    await residency.showMainWindow();
    const press = () => {
      const event = { preventDefault: vi.fn() };
      browserWindow.webContents.emit("before-input-event", event, { type: "keyDown", key: "r" });
      return event.preventDefault.mock.calls.length;
    };
    expect(press()).toBe(0);
    installs = true;
    expect(press()).toBe(1);
    await residency.close();
    expect(press()).toBe(1);
  });

  it.each([
    ["an install", true, 1],
    ["a normal quit", false, 0],
  ])("takes the menu of the window away for %s", async (_name, installs, times) => {
    const { residency, browserWindow, mainWindow } = setup({
      platform: "win32",
      holdMainWindow: () => installs,
    });
    await residency.showMainWindow();
    mainWindow.current.mockReturnValue(browserWindow);
    expect(browserWindow.setMenu).not.toHaveBeenCalled();
    await residency.close();
    await residency.close();
    expect(browserWindow.setMenu.mock.calls).toEqual(Array.from({ length: times }, () => [null]));
  });

  it("closes without a window during an install", async () => {
    const { residency } = setup({ platform: "win32", holdMainWindow: () => true });
    await residency.start();
    await expect(residency.close()).resolves.toBeUndefined();
    expect(mocks.FakeTray.instances[0]!.destroy).toHaveBeenCalledOnce();
  });

  it("opens neither the window nor Settings once the install has started", async () => {
    const { residency, browserWindow, mainWindow } = setup({
      platform: "win32",
      holdMainWindow: () => true,
    });
    await residency.close();
    await residency.showMainWindow();
    expect(mainWindow.show).not.toHaveBeenCalled();
    expect(browserWindow.webContents.send).not.toHaveBeenCalled();
  });

  it("holds no key on a Mac", async () => {
    const { residency, browserWindow } = setup({ platform: "darwin" });
    await residency.showMainWindow();
    expect(browserWindow.webContents.listenerCount("before-input-event")).toBe(0);
  });

  it.each([false, true])(
    "neither hides nor closes the main window during an install, already closing: %s",
    async (closing) => {
      let installs = true;
      const { residency, browserWindow } = setup({
        platform: "win32",
        holdMainWindow: () => installs,
      });
      await residency.showMainWindow();
      if (closing) await residency.close();
      const closeButton = { preventDefault: vi.fn() };
      browserWindow.emit("close", closeButton);
      expect(closeButton.preventDefault).toHaveBeenCalledOnce();
      expect(browserWindow.hide).not.toHaveBeenCalled();

      installs = false;
      const afterwards = { preventDefault: vi.fn() };
      browserWindow.emit("close", afterwards);
      expect(afterwards.preventDefault).toHaveBeenCalledTimes(closing ? 0 : 1);
      expect(browserWindow.hide).toHaveBeenCalledTimes(closing ? 0 : 1);
    },
  );

  it("uses effective Windows Startup Apps truth in the native menu", async () => {
    const executablePath = String.raw`C:\Users\Athlete\Enduragent.exe`;
    const { residency } = setup({ platform: "win32", loginItemExecutablePath: executablePath });
    mocks.app.getLoginItemSettings.mockReturnValue(loginState("enabled", true) as never);
    mocks.app.getLoginItemSettings.mockReturnValueOnce({
      ...loginState("enabled", true),
      executableWillLaunchAtLogin: false,
    } as never);

    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("right-click");

    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    expect(menu[3]).toMatchObject({ type: "checkbox", checked: false, enabled: true });
    expect(mocks.app.getLoginItemSettings).toHaveBeenCalledWith({
      path: executablePath,
      args: [WINDOWS_BACKGROUND_AT_LOGIN_ARGUMENT],
    });
  });

  it("leaves Start at login out of the menu when login items are unavailable", async () => {
    const { residency, events, mainWindow } = setup({
      platform: "win32",
      loginItemAvailable: false,
    });

    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("right-click");

    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    expect(menu.map((item) => item.label ?? item.type)).toEqual([
      "Open Enduragent",
      "separator",
      "Settings…",
      "separator",
      "Quit Enduragent",
    ]);
    expect(mocks.app.getLoginItemSettings).not.toHaveBeenCalled();
    expect(mocks.app.setLoginItemSettings).not.toHaveBeenCalled();
    expect(events.some((event) => (event as { type: string }).type === "login-item-read")).toBe(
      false,
    );
    (menu[0]!.click as () => void)();
    await vi.waitFor(() => expect(mainWindow.show).toHaveBeenCalledOnce());
  });

  it("reads and sets Start at login for the window through the same durable path as the menu", async () => {
    const { residency, persistLoginPreference } = setup();
    mocks.app.getLoginItemSettings.mockReturnValueOnce(
      loginState("not-registered", false) as never,
    );
    expect(residency.startAtLogin()).toEqual({ kind: "known", enabled: false });
    mocks.app.getLoginItemSettings
      .mockReturnValueOnce(loginState("not-registered", false) as never)
      .mockReturnValueOnce(loginState("enabled", true) as never)
      .mockReturnValueOnce(loginState("enabled", true) as never);
    await expect(residency.setStartAtLogin(true)).resolves.toEqual({
      kind: "known",
      enabled: true,
    });
    expect(persistLoginPreference).toHaveBeenCalledWith(true);
    expect(mocks.app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true });
    await residency.close();
    expect(residency.startAtLogin()).toEqual({ kind: "unavailable" });
  });

  it("reports Start at login unavailable inside a Store package", async () => {
    const { residency, persistLoginPreference } = setup({ loginItemAvailable: false });
    expect(residency.startAtLogin()).toEqual({ kind: "unavailable" });
    await expect(residency.setStartAtLogin(true)).resolves.toEqual({ kind: "unavailable" });
    expect(persistLoginPreference).not.toHaveBeenCalled();
  });

  it("builds a fresh exact native menu and uses current checkbox truth", async () => {
    const { residency, mainWindow, events } = setup();
    await residency.start();
    const tray = mocks.FakeTray.instances[0]!;
    mocks.app.getLoginItemSettings
      .mockReturnValueOnce(loginState("enabled", true) as never)
      .mockReturnValueOnce(loginState("not-registered", false) as never);
    await tray.emit("right-click");
    await tray.emit("right-click");
    expect(mocks.app.getLoginItemSettings).toHaveBeenCalledTimes(2);
    expect(mocks.buildFromTemplate).toHaveBeenCalledTimes(2);
    const first = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    expect(first.map((item) => item.label ?? item.type)).toEqual([
      "Open Enduragent",
      "separator",
      "Settings…",
      "Start in background at login",
      "separator",
      "Quit Enduragent",
    ]);
    expect(first[3]).toMatchObject({ type: "checkbox", checked: true, enabled: true });
    (first[0]!.click as () => void)();
    await vi.waitFor(() => expect(mainWindow.show).toHaveBeenCalledOnce());
    (first[3]!.click as (item: { checked: boolean }) => void)({ checked: false });
    await vi.waitFor(() =>
      expect(mocks.app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: false }),
    );
    expect(events).toContainEqual({ type: "main-window-shown" });
  });

  it("reports which tray menu item was used, and nothing for opening the menu", async () => {
    const { residency, trayItems } = setup();
    await residency.start();
    mocks.app.getLoginItemSettings.mockReturnValue(loginState("enabled", true) as never);
    await mocks.FakeTray.instances[0]!.emit("right-click");
    expect(trayItems).toEqual([]);
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    (menu[0]!.click as () => void)();
    (menu[2]!.click as () => void)();
    (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: false });
    (menu[5]!.click as () => void)();
    expect(trayItems).toEqual(["open", "settings", "start-at-login", "quit"]);
    await residency.close();
  });

  it("opens Settings only after the main window is ready", async () => {
    const { residency, mainWindow, browserWindow } = setup();
    const opening = deferred<typeof browserWindow>();
    mainWindow.show.mockReturnValueOnce(opening.promise);
    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

    (menu[2]!.click as () => void)();

    expect(mainWindow.show).toHaveBeenCalledOnce();
    expect(browserWindow.webContents.send).not.toHaveBeenCalled();
    opening.resolve(browserWindow);
    await vi.waitFor(() =>
      expect(browserWindow.webContents.send).toHaveBeenCalledWith("enduragent:open-settings"),
    );
  });

  it("does not send Settings after residency closes while the main window is opening", async () => {
    const { residency, mainWindow, browserWindow } = setup();
    const opening = deferred<typeof browserWindow>();
    mainWindow.show.mockReturnValueOnce(opening.promise);
    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    (menu[2]!.click as () => void)();

    await residency.close();
    opening.resolve(browserWindow);
    await opening.promise;

    expect(browserWindow.webContents.send).not.toHaveBeenCalled();
  });

  it("reports Settings window failures without sending the navigation request", async () => {
    const { residency, mainWindow, browserWindow, reportFailure } = setup();
    mainWindow.show.mockRejectedValueOnce(new Error("private path"));
    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

    (menu[2]!.click as () => void)();

    await vi.waitFor(() => expect(reportFailure).toHaveBeenCalledWith("show-window"));
    expect(browserWindow.webContents.send).not.toHaveBeenCalled();
  });

  it("keeps Open and Quit usable when reads fail and emits fixed failure tags only", async () => {
    const secret = new Error("private setting path");
    secret.stack = "private stack";
    const { residency, reportFailure, mainWindow } = setup();
    await residency.start();
    mocks.app.getLoginItemSettings.mockImplementation(() => {
      throw secret;
    });
    await mocks.FakeTray.instances[0]!.emit("right-click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    expect(menu[0]!.click).toBeTypeOf("function");
    expect(menu[3]).toMatchObject({ checked: false, enabled: false });
    expect(menu[5]!.click).toBeTypeOf("function");
    expect(reportFailure).toHaveBeenCalledWith("read-login-item");
    expect(JSON.stringify(reportFailure.mock.calls)).not.toContain(secret.message);
    (menu[0]!.click as () => void)();
    await vi.waitFor(() => expect(mainWindow.show).toHaveBeenCalledOnce());
    (menu[5]!.click as () => void)();
    expect(mocks.app.quit).toHaveBeenCalledOnce();
  });

  it("re-reads after setter failure and reports no caught value", async () => {
    const { residency, reportFailure, events, persistLoginPreference } = setup();
    await residency.start();
    mocks.app.getLoginItemSettings
      .mockReturnValueOnce(loginState() as never)
      .mockReturnValueOnce(loginState("not-registered") as never);
    mocks.app.setLoginItemSettings.mockImplementation(() => {
      throw new Error("private setter path");
    });
    await mocks.FakeTray.instances[0]!.emit("right-click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: true });
    await vi.waitFor(() => expect(reportFailure).toHaveBeenCalledWith("set-login-item"));
    expect(persistLoginPreference.mock.calls).toEqual([[true], [false]]);
    expect(mocks.app.getLoginItemSettings).toHaveBeenCalled();
    expect(events).toContainEqual({ type: "login-item-read", state: loginState("not-registered") });
  });

  it.each(["refused", "uncertain"] as const)(
    "leaves the OS login item unchanged when durable preference storage is %s",
    async (status) => {
      const { residency, reportFailure, persistLoginPreference } = setup();
      persistLoginPreference.mockResolvedValueOnce({ status } as never);
      await residency.start();
      mocks.app.getLoginItemSettings.mockReturnValue(loginState("not-registered", false) as never);
      await mocks.FakeTray.instances[0]!.emit("right-click");
      const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

      (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: true });

      await vi.waitFor(() => expect(persistLoginPreference).toHaveBeenCalledWith(true));
      expect(mocks.app.setLoginItemSettings).not.toHaveBeenCalled();
      expect(reportFailure).toHaveBeenCalledWith("set-login-item");
    },
  );

  it("deduplicates quit and destroys the tray exactly once", async () => {
    const { residency } = setup();
    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("click");
    residency.quit();
    residency.quit();
    expect(mocks.app.quit).toHaveBeenCalledOnce();
    const firstClose = residency.close();
    expect(residency.close()).toBe(firstClose);
    await firstClose;
    expect(mocks.FakeTray.instances[0]!.destroy).toHaveBeenCalledOnce();
    expect(mocks.order.at(-1)).toBe("tray-destroy");
    expect(mocks.app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it("fences captured tray callbacks and waits for a pending durable login-item update", async () => {
    const persistence = deferred<{ readonly status: "stored"; readonly enabled: true }>();
    const { residency, mainWindow, persistLoginPreference } = setup();
    persistLoginPreference.mockReturnValueOnce(persistence.promise);
    await residency.start();
    const tray = mocks.FakeTray.instances[0]!;
    let openAtLogin = false;
    mocks.app.getLoginItemSettings.mockImplementation(
      () => loginState(openAtLogin ? "enabled" : "not-registered", openAtLogin) as never,
    );
    mocks.app.setLoginItemSettings.mockImplementation((settings) => {
      openAtLogin = settings.openAtLogin;
    });
    await tray.emit("click");
    await tray.emit("right-click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

    (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: true });
    await vi.waitFor(() => expect(persistLoginPreference).toHaveBeenCalledWith(true));

    const close = residency.close();
    let settled = false;
    void close.then(() => {
      settled = true;
    });
    await Promise.resolve();

    expect(settled).toBe(false);
    expect(tray.destroy).toHaveBeenCalledOnce();
    (menu[0]!.click as () => void)();
    (menu[2]!.click as () => void)();
    (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: false });
    (menu[5]!.click as () => void)();
    expect(mainWindow.show).not.toHaveBeenCalled();
    expect(persistLoginPreference).toHaveBeenCalledTimes(1);
    expect(mocks.app.quit).not.toHaveBeenCalled();

    persistence.resolve({ status: "stored", enabled: true });
    await close;

    expect(mocks.app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true });
    expect(settled).toBe(true);
  });

  it("waits for durable compensation and OS restoration after a login-item setter failure", async () => {
    const compensation = deferred<{ readonly status: "stored"; readonly enabled: false }>();
    const { residency, reportFailure, persistLoginPreference } = setup();
    persistLoginPreference
      .mockResolvedValueOnce({ status: "stored", enabled: true })
      .mockReturnValueOnce(compensation.promise);
    mocks.app.getLoginItemSettings.mockReturnValue(loginState("not-registered", false) as never);
    mocks.app.setLoginItemSettings
      .mockImplementationOnce(() => {
        throw new TypeError();
      })
      .mockImplementationOnce(() => undefined);
    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("right-click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

    (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: true });
    await vi.waitFor(() => expect(persistLoginPreference).toHaveBeenNthCalledWith(2, false));

    const close = residency.close();
    let settled = false;
    void close.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(mocks.app.setLoginItemSettings).toHaveBeenCalledTimes(1);

    compensation.resolve({ status: "stored", enabled: false });
    await close;

    expect(mocks.app.setLoginItemSettings.mock.calls).toEqual([
      [{ openAtLogin: true }],
      [{ openAtLogin: false }],
    ]);
    expect(reportFailure).toHaveBeenCalledWith("set-login-item");
    expect(settled).toBe(true);
  });

  it("converges the OS to the durable new preference when compensation is refused", async () => {
    const { residency, persistLoginPreference, reportFailure } = setup();
    persistLoginPreference
      .mockResolvedValueOnce({ status: "stored", enabled: true })
      .mockResolvedValueOnce({ status: "refused" });
    let openAtLogin = false;
    mocks.app.getLoginItemSettings.mockImplementation(
      () => loginState(openAtLogin ? "enabled" : "not-registered", openAtLogin) as never,
    );
    mocks.app.setLoginItemSettings
      .mockImplementationOnce(() => {
        throw new TypeError();
      })
      .mockImplementationOnce(({ openAtLogin: requested }) => {
        openAtLogin = requested;
      });
    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("right-click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

    (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: true });
    await vi.waitFor(() => expect(reportFailure).toHaveBeenCalledWith("set-login-item"));
    await residency.close();

    expect(persistLoginPreference.mock.calls).toEqual([[true], [false]]);
    expect(mocks.app.setLoginItemSettings.mock.calls).toEqual([
      [{ openAtLogin: true }],
      [{ openAtLogin: true }],
    ]);
    expect(openAtLogin).toBe(true);
  });

  it("re-reads and reports when observing the converged state fails", async () => {
    const reportFailure = vi.fn();
    const persistLoginPreference = vi
      .fn<(enabled: boolean) => Promise<BackgroundAtLoginPreferenceWriteResult>>()
      .mockResolvedValueOnce({ status: "stored", enabled: true })
      .mockResolvedValueOnce({ status: "refused" });
    const readStates: unknown[] = [];
    const residency = createDesktopResidency({
      app: mocks.app as never,
      mainWindow: { current: vi.fn(() => null), show: vi.fn() } as never,
      trayIconPath: "/synthetic/trayTemplate.png",
      platform: "darwin",
      persistLoginPreference,
      reportFailure,
      observe: (event) => {
        if (event.type === "login-item-set") throw new TypeError("observer failed");
        if (event.type === "login-item-read") readStates.push(event.state);
      },
    });
    let openAtLogin = false;
    mocks.app.getLoginItemSettings.mockImplementation(
      () => loginState(openAtLogin ? "enabled" : "not-registered", openAtLogin) as never,
    );
    mocks.app.setLoginItemSettings
      .mockImplementationOnce(() => {
        throw new TypeError();
      })
      .mockImplementationOnce(({ openAtLogin: requested }) => {
        openAtLogin = requested;
      });
    await residency.start();
    await mocks.FakeTray.instances[0]!.emit("right-click");
    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

    (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: true });
    await vi.waitFor(() => expect(reportFailure).toHaveBeenCalledWith("set-login-item"));
    await residency.close();

    expect(reportFailure.mock.calls).toEqual([["set-login-item"]]);
    expect(readStates).toEqual([
      loginState("not-registered", false),
      loginState("not-registered", false),
      loginState("enabled", true),
    ]);
  });

  it("omits Start at login by default inside a Store package", async () => {
    Object.defineProperty(process, "windowsStore", { value: true, configurable: true });
    try {
      const residency = createDesktopResidency({
        app: mocks.app as never,
        mainWindow: { current: vi.fn(() => null), show: vi.fn() } as never,
        trayIconPath: "/synthetic/tray.ico",
        platform: "win32",
        persistLoginPreference: vi.fn(),
        reportFailure: vi.fn(),
      });
      await residency.start();
      await mocks.FakeTray.instances[0]!.emit("right-click");
    } finally {
      Reflect.deleteProperty(process, "windowsStore");
    }

    const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;
    expect(menu.map((item) => item.label ?? item.type)).not.toContain(
      "Start in background at login",
    );
    expect(mocks.app.getLoginItemSettings).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform === "win32")(
    "keeps a partial OS enablement restart-safe when durable compensation is uncertain",
    async () => {
      const root = join(await scratch(), "preferences");
      const seed = createBackgroundAtLoginPreferenceStore({ root, createId: () => "seed" });
      await expect(seed.set(true)).resolves.toEqual({ status: "stored", enabled: true });
      await writeFile(
        join(root, BACKGROUND_AT_LOGIN_PREFERENCE_FILE_NAME),
        `${JSON.stringify({ schemaVersion: 1, enabled: false })}\n`,
        { mode: LOGIN_ITEM_PREFERENCE_FILE_MODE },
      );
      let syncCount = 0;
      const syncDirectory = async (path: string): Promise<void> => {
        syncCount += 1;
        if (syncCount >= 3) throw new TypeError();
        const directory = await open(path, "r");
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      };
      let renameCount = 0;
      const renameFile: typeof rename = async (from, to) => {
        renameCount += 1;
        if (renameCount === 3) throw new TypeError();
        await rename(from, to);
      };
      const faulted = createBackgroundAtLoginPreferenceStore({
        root,
        createId: () => "faulted",
        renameFile,
        syncDirectory,
      });
      const { residency, persistLoginPreference, reportFailure } = setup();
      const persistenceResults: unknown[] = [];
      persistLoginPreference.mockImplementation(async (enabled) => {
        const result = await faulted.set(enabled);
        persistenceResults.push(result);
        return result;
      });
      let openAtLogin = false;
      mocks.app.getLoginItemSettings.mockImplementation(
        () => loginState(openAtLogin ? "enabled" : "not-registered", openAtLogin) as never,
      );
      mocks.app.setLoginItemSettings.mockImplementation(({ openAtLogin: requested }) => {
        openAtLogin = requested;
        throw new TypeError();
      });
      await residency.start();
      await mocks.FakeTray.instances[0]!.emit("right-click");
      const menu = mocks.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>;

      (menu[3]!.click as (item: { checked: boolean }) => void)({ checked: true });
      await vi.waitFor(() => expect(reportFailure).toHaveBeenCalledWith("set-login-item"));
      await residency.close();

      expect(mocks.app.setLoginItemSettings).toHaveBeenCalledOnce();
      expect(openAtLogin).toBe(true);
      expect(persistLoginPreference.mock.calls).toEqual([[true], [false]]);
      expect(persistenceResults).toEqual([
        { status: "stored", enabled: true },
        { status: "uncertain" },
      ]);
      const reopened = createBackgroundAtLoginPreferenceStore({ root });
      await expect(reopened.read()).resolves.toEqual({
        state: "configured",
        enabled: false,
        loginLaunchBehavior: "background",
      });
      await expect(
        shouldStartInBackgroundAtLogin(
          { getLoginItemSettings: () => ({ wasOpenedAtLogin: openAtLogin }) } as never,
          reopened,
        ),
      ).resolves.toBe(true);
    },
  );

  it("reports show failures by operation and keeps observer data closed", async () => {
    const { residency, reportFailure, mainWindow, events } = setup();
    mainWindow.show.mockRejectedValue(new Error("secret token and path"));
    await residency.showMainWindow();
    expect(reportFailure).toHaveBeenCalledWith("show-window");
    expect(JSON.stringify(reportFailure.mock.calls)).not.toContain("secret");
    expect(events).toEqual([]);
  });

  it("presents the initial window only after its renderer URL loads", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/main/index.ts"), "utf8");
    const creationStart = source.indexOf("windowCreation = (async () => {");
    const prepare = source.indexOf("connectionIpc.prepareDocumentNavigation", creationStart);
    const load = source.indexOf(
      "const initialNavigation = startRendererNavigation(created, navigationUrl);",
      prepare,
    );
    const waitForCurrent = source.indexOf(
      "await rendererNavigationTracker.waitForCurrent(initialNavigation);",
      load,
    );
    const restore = source.indexOf("if (created.isMinimized()) created.restore();", load);
    const show = source.indexOf("created.show();", load);
    const focus = source.indexOf("created.focus();", load);
    const creationEnd = source.indexOf("windowCreation = undefined;", focus);
    const residencyStart = source.indexOf("await residency.start();", creationEnd);
    const initialShow = source.indexOf(
      "const initialWindow = desktopStartedInBackground ? undefined : await mainWindow.show();",
      residencyStart,
    );

    expect(source).not.toContain('created.once("ready-to-show"');
    expect(creationStart).toBeGreaterThanOrEqual(0);
    expect(prepare).toBeGreaterThan(creationStart);
    expect(load).toBeGreaterThan(prepare);
    expect(waitForCurrent).toBeGreaterThan(load);
    expect(restore).toBeGreaterThan(waitForCurrent);
    expect(show).toBeGreaterThan(restore);
    expect(focus).toBeGreaterThan(show);
    expect(creationEnd).toBeGreaterThan(focus);
    expect(residencyStart).toBeGreaterThan(creationEnd);
    expect(initialShow).toBeGreaterThan(residencyStart);
  });

  it("reports tray-start and keeps running when the tray icon cannot load", async () => {
    const { residency, reportFailure, events } = setup();
    mocks.image.isEmpty.mockReturnValue(true);
    await expect(residency.start()).resolves.toBeUndefined();
    expect(mocks.FakeTray.instances).toHaveLength(0);
    expect(reportFailure).toHaveBeenCalledWith("tray-start");
    expect(events).toEqual([]);
    await residency.close();
    residency.quit();
    expect(mocks.app.quit).toHaveBeenCalledOnce();
  });

  it("anchors the tray icon to the build output instead of the launch-dependent app path", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/main/index.ts"), "utf8");
    expect(source).toContain("trayIconPath: desktopTrayIconPath(mainDirectory, process.platform)");
    expect(desktopTrayIconPath("/synthetic/out/main", "win32")).toBe(
      resolve("/synthetic/out/main", "../../resources/tray.ico"),
    );
    expect(desktopTrayIconPath("/synthetic/out/main", "darwin")).toBe(
      resolve("/synthetic/out/main", "../../resources/trayTemplate.png"),
    );
    expect(source).not.toContain('join(app.getAppPath(), "resources"');
  });

  it("keeps the production failure adapter closed and gates the loser before bootstrap", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/main/index.ts"), "utf8");
    expect(source).toContain("desktop-residency-failure ${operation}\\n");
    expect(source).toContain("if (!startRequestedPackagedProbe(process.argv)) {");
    expect(source).toContain("const primaryInstance = app.requestSingleInstanceLock();");
    expect(source).toMatch(/if \(!primaryInstance\) \{\s+void exitSecondaryDesktop\(\);/u);
    mocks.app.requestSingleInstanceLock.mockReturnValueOnce(false);
    await import("../src/main/index.js");
    await vi.waitFor(() => expect(mocks.app.exit).toHaveBeenCalledWith(0));
    expect(mocks.crashReporter.start).toHaveBeenCalledWith({ uploadToServer: false });
    expect(mocks.app.listenerCount("render-process-gone")).toBe(1);
    expect(mocks.app.listenerCount("child-process-gone")).toBe(1);
    expect(mocks.app.exit).toHaveBeenCalledWith(0);
    expect(mocks.app.whenReady).not.toHaveBeenCalled();
    expect(mocks.app.commandLine.appendSwitch).not.toHaveBeenCalled();
    expect(mocks.BrowserWindow).not.toHaveBeenCalled();
    expect(mocks.FakeTray.instances).toHaveLength(0);
    expect(mocks.app.getLoginItemSettings).not.toHaveBeenCalled();
    expect(mocks.app.setLoginItemSettings).not.toHaveBeenCalled();
    expect(mocks.supervisor).not.toHaveBeenCalled();
  }, 30_000);
});
