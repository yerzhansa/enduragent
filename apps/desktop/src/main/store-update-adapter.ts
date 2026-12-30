import { isDesktopUpdateAvailable } from "./desktop-version.js";
import { createSafeLog } from "./safe-log.js";
import {
  formatHresult,
  type WindowsStore,
  type WindowsStoreAnswer,
  type WindowsStoreCall,
  type WindowsStoreProgress,
  type WindowsStoreUpdateCall,
  type WindowsStoreUpdateOutcome,
  type WindowsStoreUpdates,
} from "./windows-store-binding.js";

const NO_STORE_HRESULT = 0x803f6101;
const STORE_VERSION = /^(\d+\.\d+\.\d+)\.0$/u;

export type StoreCallStyle = "silent" | "window";
export type StoreOutcome = "done" | "declined" | "failed";

export interface StoreUpdate {
  readonly kind: "update";
  readonly version?: string;
  readonly handle: WindowsStoreUpdates;
}

export type StoreList =
  | { readonly kind: "empty" }
  | { readonly kind: "no-store" }
  | { readonly kind: "failed" }
  | StoreUpdate;

export interface StoreProgress {
  readonly packageName: string;
  readonly state: string;
  readonly step: "waiting" | "downloading" | "deploying";
  readonly downloadedBytes: number;
  readonly packageBytes: number;
  readonly packageProgress: number;
  readonly totalProgress: number;
}

export interface StoreCall<Value> {
  readonly answer: Promise<Value>;
  giveUp(how: "cancel" | "leave"): void;
}

export interface StoreUpdates {
  list(): StoreCall<StoreList>;
  silentAllowed(): StoreCall<boolean | "failed">;
  download(
    update: StoreUpdate,
    how: StoreCallStyle,
    onProgress: (progress: StoreProgress) => void,
  ): StoreCall<StoreOutcome>;
  install(update: StoreUpdate, how: StoreCallStyle): StoreCall<StoreOutcome>;
  registerRestart(): boolean;
}

function higherVersion(updates: WindowsStoreUpdates, running: string): string | undefined {
  if (updates.packages.length !== 1) return undefined;
  const version = STORE_VERSION.exec(updates.packages[0]?.packageVersion ?? "")?.[1];
  return version !== undefined && isDesktopUpdateAvailable(version, running) ? version : undefined;
}

function progressStep(progress: WindowsStoreProgress): StoreProgress["step"] {
  switch (progress.state) {
    case "downloading":
    case "deploying":
      return progress.state;
    case "completed":
    case "canceled":
    case "other-error":
      return "waiting";
    default:
      return progress.downloadedBytes > 0 ? "downloading" : "waiting";
  }
}

function eachPackageCompleted(outcome: WindowsStoreUpdateOutcome): boolean {
  return (
    outcome.overallState === "completed" &&
    outcome.packages.every((entry) => entry.state === "completed")
  );
}

export function createStoreUpdates(input: {
  readonly store: WindowsStore;
  readonly ownerWindow: () => Buffer | undefined;
  readonly currentVersion: string;
  readonly log?: (message: string) => void;
}): StoreUpdates {
  const { store } = input;
  const log = createSafeLog(input.log);

  const describe = (answer: WindowsStoreAnswer<unknown>): string => {
    if (answer.status === "failed") return formatHresult(answer.hresult);
    return answer.status;
  };

  const ask = <Given, Value>(
    name: string,
    start: (ownerWindow: Buffer) => WindowsStoreCall<Given>,
    read: (answer: WindowsStoreAnswer<Given>) => Value,
    failed: Value,
  ): StoreCall<Value> => {
    let call: WindowsStoreCall<Given> | undefined;
    let open = true;
    const answer = new Promise<Value>((resolve) => {
      const settle = (end: string, value: Value): void => {
        log(`desktop-store-update ${name} ${end}`);
        if (!open) return;
        open = false;
        resolve(value);
      };
      try {
        const ownerWindow = input.ownerWindow();
        if (ownerWindow === undefined) throw new TypeError("no owner window");
        call = start(ownerWindow);
        call.answer
          .then((given) => settle(describe(given), read(given)))
          .catch(() => settle("rejected", failed));
      } catch {
        settle("not-started", failed);
      }
    });
    return {
      answer,
      giveUp(how) {
        if (!open) return;
        open = false;
        if (how === "leave") return;
        try {
          call?.cancel();
        } catch {
          log(`desktop-store-update ${name} cancel-failed`);
        }
      },
    };
  };

  const outcomeOf =
    (kind: "download" | "install", how: StoreCallStyle) =>
    (answer: WindowsStoreAnswer<WindowsStoreUpdateOutcome>): StoreOutcome => {
      if (how === "window" && answer.status === "canceled") return "declined";
      if (answer.status !== "completed") return "failed";
      const { overallState, packages } = answer.value;
      const states = packages.map((entry) => entry.state).join(",");
      log(`desktop-store-update ${kind}-${how} overall=${overallState} packages=${states}`);
      if (how === "window" && overallState === "canceled") return "declined";
      if (kind === "install" && packages.length === 0) return "failed";
      return eachPackageCompleted(answer.value) ? "done" : "failed";
    };

  return {
    list: () =>
      ask<WindowsStoreUpdates, StoreList>(
        "list",
        (ownerWindow) => store.getUpdates(ownerWindow),
        (answer) => {
          if (answer.status === "failed" && answer.hresult === NO_STORE_HRESULT) {
            return { kind: "no-store" };
          }
          if (answer.status !== "completed") return { kind: "failed" };
          if (answer.value.packages.length === 0) return { kind: "empty" };
          const version = higherVersion(answer.value, input.currentVersion);
          return version === undefined
            ? { kind: "update", handle: answer.value }
            : { kind: "update", version, handle: answer.value };
        },
        { kind: "failed" },
      ),
    silentAllowed: () =>
      ask<boolean, boolean | "failed">(
        "silent-allowed",
        (ownerWindow) => store.canSilentlyDownload(ownerWindow),
        (answer) => (answer.status === "completed" ? answer.value : "failed"),
        "failed",
      ),
    download(update, how, onProgress) {
      const start: WindowsStoreUpdateCall =
        how === "silent" ? store.trySilentDownload : store.requestDownload;
      return ask(
        `download-${how}`,
        (ownerWindow) =>
          start(ownerWindow, update.handle, (progress) =>
            onProgress({
              packageName: progress.packageFamilyName,
              state: progress.state,
              step: progressStep(progress),
              downloadedBytes: progress.downloadedBytes,
              packageBytes: progress.packageBytes,
              packageProgress: progress.packageProgress,
              totalProgress: progress.totalProgress,
            }),
          ),
        outcomeOf("download", how),
        "failed",
      );
    },
    install(update, how) {
      const start: WindowsStoreUpdateCall =
        how === "silent" ? store.trySilentDownloadAndInstall : store.requestDownloadAndInstall;
      return ask(
        `install-${how}`,
        (ownerWindow) => start(ownerWindow, update.handle),
        outcomeOf("install", how),
        "failed",
      );
    },
    registerRestart() {
      try {
        const answer = store.registerRestart("");
        if (answer.status !== "completed") log(`desktop-store-update register ${describe(answer)}`);
        return answer.status === "completed";
      } catch {
        log("desktop-store-update register failed");
        return false;
      }
    },
  };
}
