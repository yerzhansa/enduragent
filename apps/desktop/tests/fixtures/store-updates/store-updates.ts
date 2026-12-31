import { ipcMain, type App } from "electron";
import {
  DESKTOP_CONNECTION_CHANNEL,
  DESKTOP_UPDATE_CHECK_CHANNEL,
} from "../../../src/main/constants.js";
import { STORE_FIRST_CHECK_MS } from "../../../src/main/store-update-controller.js";
import { openStoreUpdates as openRealStoreUpdates } from "../../../src/main/store-updates.js";
import type { WindowsStore, WindowsStoreCall } from "../../../src/main/windows-store-binding.js";

export type StoreQuestion =
  | "getUpdates"
  | "canSilentlyDownload"
  | "trySilentDownload"
  | "requestDownload"
  | "trySilentDownloadAndInstall"
  | "requestDownloadAndInstall";

export interface StoreInMain {
  readonly recordRoot: string;
  readonly wiring: string[];
  readonly questions: StoreQuestion[];
  readonly waiting: { readonly question: StoreQuestion; answer(value: unknown): void }[];
}

function createFakeWindowsStore(main: StoreInMain): WindowsStore {
  const ask =
    (question: StoreQuestion) =>
    <Value>(): WindowsStoreCall<Value> => {
      main.questions.push(question);
      return {
        answer: new Promise((resolve) => {
          main.waiting.push({
            question,
            answer: (value) => resolve({ status: "completed", value: value as Value }),
          });
        }),
        cancel: () => ({ status: "completed", value: "asked-windows" }),
      };
    };
  return {
    getUpdates: ask("getUpdates"),
    canSilentlyDownload: ask("canSilentlyDownload"),
    trySilentDownload: ask("trySilentDownload"),
    requestDownload: ask("requestDownload"),
    trySilentDownloadAndInstall: ask("trySilentDownloadAndInstall"),
    requestDownloadAndInstall: ask("requestDownloadAndInstall"),
    registerRestart: () => ({ status: "completed", value: undefined }),
    unregisterRestart: () => ({ status: "completed", value: undefined }),
    getRestartFlags: () => ({ status: "completed", value: 0 }),
  };
}

function watchMessages(wiring: string[]): void {
  const handle = ipcMain.handle.bind(ipcMain);
  const removeHandler = ipcMain.removeHandler.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel === DESKTOP_UPDATE_CHECK_CHANNEL) wiring.push("update messages on");
    handle(channel, listener);
  };
  ipcMain.removeHandler = (channel) => {
    if (channel === DESKTOP_UPDATE_CHECK_CHANNEL) wiring.push("update messages off");
    if (channel === DESKTOP_CONNECTION_CHANNEL) wiring.push("connection off");
    removeHandler(channel);
  };
}

function withoutTheFirstWait<Value>(open: () => Value): Value {
  const { setTimeout } = globalThis;
  globalThis.setTimeout = ((run: () => void, delayMs?: number) =>
    setTimeout(run, delayMs === STORE_FIRST_CHECK_MS ? 0 : delayMs)) as typeof setTimeout;
  try {
    return open();
  } finally {
    globalThis.setTimeout = setTimeout;
  }
}

export function openStoreUpdates(
  app: App,
  input: Parameters<typeof openRealStoreUpdates>[1],
): ReturnType<typeof openRealStoreUpdates> {
  const main: StoreInMain = { recordRoot: input.root, wiring: [], questions: [], waiting: [] };
  Object.assign(globalThis, { storeInMain: main });
  watchMessages(main.wiring);
  const controller = withoutTheFirstWait(() =>
    openRealStoreUpdates(
      {
        isPackaged: true,
        getAppPath: () => app.getAppPath(),
        getVersion: () => app.getVersion(),
        quit: () => app.quit(),
      },
      {
        ...input,
        switchedOn: true,
        storeInstall: true,
        platform: "win32",
        loadBinding: () => ({ status: "available", store: createFakeWindowsStore(main) }),
        mainWindow() {
          const window = input.mainWindow();
          if (window === null) return null;
          return {
            getNativeWindowHandle: () => window.getNativeWindowHandle(),
            isMinimized: () => window.isMinimized(),
            restore: () => undefined,
            show: () => undefined,
          };
        },
      },
    ),
  );
  if (controller === undefined) throw new Error("the Store updates did not open");
  return {
    ...controller,
    start() {
      main.wiring.push("controller starts");
      return controller.start();
    },
    close() {
      main.wiring.push("controller closes");
      controller.close();
    },
  };
}
