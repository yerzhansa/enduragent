import type { App, BrowserWindow } from "electron";
import { createStoreUpdates } from "./store-update-adapter.js";
import { createStoreUpdateController } from "./store-update-controller.js";
import { createStoreUpdateRecord } from "./store-update-record.js";
import type { DesktopUpdateController } from "./update-state-machine.js";
import {
  isOfficialDesktopRelease,
  isStoreInstall,
  WINDOWS_STORE_UPDATES,
} from "./update-eligibility.js";
import { createSafeLog } from "./safe-log.js";
import { loadWindowsStoreBinding } from "./windows-store-binding.js";

type StoreMainWindow = Pick<
  BrowserWindow,
  "getNativeWindowHandle" | "isMinimized" | "restore" | "show"
>;

export function openStoreUpdates(
  app: Pick<App, "isPackaged" | "getAppPath" | "getVersion" | "quit">,
  input: {
    readonly securitySmokeMode: boolean;
    readonly root: string;
    readonly mainWindow: () => StoreMainWindow | null;
    readonly switchedOn?: boolean;
    readonly storeInstall?: boolean;
    readonly platform?: NodeJS.Platform;
    readonly resourcesPath?: string;
    readonly loadBinding?: typeof loadWindowsStoreBinding;
    readonly log?: (message: string) => void;
  },
): DesktopUpdateController | undefined {
  if (!(input.switchedOn ?? WINDOWS_STORE_UPDATES)) return undefined;
  if (!(input.storeInstall ?? isStoreInstall())) return undefined;
  const { mainWindow } = input;
  const platform = input.platform ?? process.platform;
  const appPath = app.getAppPath();
  const currentVersion = app.getVersion();
  if (
    !isOfficialDesktopRelease({
      isPackaged: app.isPackaged,
      platform,
      securitySmokeMode: input.securitySmokeMode,
      appPath,
      currentVersion,
    })
  ) {
    return undefined;
  }
  const loaded = (input.loadBinding ?? loadWindowsStoreBinding)({
    platform,
    packaged: app.isPackaged,
    resourcesPath: input.resourcesPath ?? process.resourcesPath,
    applicationPath: appPath,
  });
  if (loaded.status !== "available") {
    createSafeLog(input.log)(`desktop-store-update module-${loaded.reason}`);
    return undefined;
  }
  return createStoreUpdateController({
    store: createStoreUpdates({
      store: loaded.store,
      ownerWindow: () => mainWindow()?.getNativeWindowHandle(),
      currentVersion,
      log: input.log,
    }),
    record: createStoreUpdateRecord({ root: input.root, version: currentVersion, log: input.log }),
    showWindow() {
      const window = mainWindow();
      if (window?.isMinimized() === true) window.restore();
      window?.show();
    },
    requestQuit: () => app.quit(),
    log: input.log,
  });
}
