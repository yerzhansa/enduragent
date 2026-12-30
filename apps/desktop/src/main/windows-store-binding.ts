import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";

export const WINDOWS_STORE_BINDING_FILE_NAME = "windows-store-binding.node" as const;
export const WINDOWS_STORE_BINDING_ASAR_DIRECTORY = "native" as const;
export const WINDOWS_STORE_BINDING_DEVELOPMENT_DIRECTORY = "dist/windows-store-binding" as const;

export interface WindowsStoreBindingLocation {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  readonly resourcesPath: string;
  readonly applicationPath: string;
}

export function resolveWindowsStoreBindingPath(
  location: WindowsStoreBindingLocation,
): string | undefined {
  if (location.platform !== "win32") return undefined;
  const root = location.packaged
    ? join(location.resourcesPath, "app.asar.unpacked", WINDOWS_STORE_BINDING_ASAR_DIRECTORY)
    : join(location.applicationPath, WINDOWS_STORE_BINDING_DEVELOPMENT_DIRECTORY);
  return isAbsolute(root) ? join(root, WINDOWS_STORE_BINDING_FILE_NAME) : undefined;
}
export const WINDOWS_STORE_UPDATE_STATES = [
  "pending",
  "downloading",
  "deploying",
  "completed",
  "canceled",
  "other-error",
  "low-battery",
  "wifi-recommended",
  "wifi-required",
] as const;

export type WindowsStoreUpdateState = (typeof WINDOWS_STORE_UPDATE_STATES)[number] | "unknown";

export interface WindowsStorePackage {
  readonly packageFamilyName: string;
  readonly packageVersion: string;
  readonly mandatory: boolean;
}

export interface WindowsStoreUpdates {
  readonly packages: readonly WindowsStorePackage[];
  readonly handle: unknown;
}

export interface WindowsStoreProgress {
  readonly packageFamilyName: string;
  readonly packageBytes: number;
  readonly downloadedBytes: number;
  readonly packageProgress: number;
  readonly totalProgress: number;
  readonly state: WindowsStoreUpdateState;
}

export interface WindowsStoreUpdateOutcome {
  readonly overallState: WindowsStoreUpdateState;
  readonly packages: readonly WindowsStoreProgress[];
}

export type WindowsStoreCancel = "asked-windows" | "ended-without-windows";

export type WindowsStoreAnswer<Value> =
  | { readonly status: "completed"; readonly value: Value }
  | { readonly status: "canceled" }
  | WindowsStoreFailure;

export interface WindowsStoreFailure {
  readonly status: "failed";
  readonly hresult: number;
}

export interface WindowsStoreCall<Value> {
  readonly answer: Promise<WindowsStoreAnswer<Value>>;
  cancel(): WindowsStoreAnswer<WindowsStoreCancel>;
}

export type WindowsStoreUpdateCall = (
  ownerWindow: Buffer,
  updates: WindowsStoreUpdates,
  onProgress?: (progress: WindowsStoreProgress) => void,
  onStarted?: () => void,
) => WindowsStoreCall<WindowsStoreUpdateOutcome>;

export interface WindowsStore {
  getUpdates(ownerWindow: Buffer, onStarted?: () => void): WindowsStoreCall<WindowsStoreUpdates>;
  canSilentlyDownload(ownerWindow: Buffer): WindowsStoreCall<boolean>;
  readonly trySilentDownload: WindowsStoreUpdateCall;
  readonly requestDownload: WindowsStoreUpdateCall;
  readonly trySilentDownloadAndInstall: WindowsStoreUpdateCall;
  readonly requestDownloadAndInstall: WindowsStoreUpdateCall;
  registerRestart(commandLine: string): WindowsStoreAnswer<undefined>;
  unregisterRestart(): WindowsStoreAnswer<undefined>;
  getRestartFlags(): WindowsStoreAnswer<number>;
}

export type WindowsStoreLoad =
  | { readonly status: "available"; readonly store: WindowsStore }
  | {
      readonly status: "not-available";
      readonly reason: "unsupported-platform" | "missing" | "load-failed" | "invalid";
    };

const NATIVE_FUNCTIONS = [
  "getUpdates",
  "canSilentlyDownload",
  "trySilentDownload",
  "requestDownload",
  "trySilentDownloadAndInstall",
  "requestDownloadAndInstall",
  "cancel",
  "registerRestart",
  "unregisterRestart",
  "getRestartFlags",
] as const;

type NativeFunction = (typeof NATIVE_FUNCTIONS)[number];
type NativeBinding = Readonly<Record<NativeFunction, (...args: readonly unknown[]) => unknown>>;

const S_OK = 0;
const S_FALSE = 1;
const E_UNEXPECTED = 0x8000ffff;
const UNEXPECTED: WindowsStoreFailure = Object.freeze({ status: "failed", hresult: E_UNEXPECTED });

export function formatHresult(hresult: number): string {
  return `0x${hresult.toString(16).toUpperCase().padStart(8, "0")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHresult(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function isNativeBinding(value: unknown): value is NativeBinding {
  return isRecord(value) && NATIVE_FUNCTIONS.every((name) => typeof value[name] === "function");
}

function parseState(value: unknown): WindowsStoreUpdateState | undefined {
  if (typeof value !== "number") return undefined;
  return WINDOWS_STORE_UPDATE_STATES[value] ?? "unknown";
}

function parseUpdates(value: unknown): WindowsStoreUpdates | undefined {
  if (!isRecord(value) || !Array.isArray(value.packages)) return undefined;
  const packages: WindowsStorePackage[] = [];
  for (const entry of value.packages as readonly unknown[]) {
    if (
      !isRecord(entry) ||
      typeof entry.packageFamilyName !== "string" ||
      typeof entry.packageVersion !== "string" ||
      typeof entry.mandatory !== "boolean"
    ) {
      return undefined;
    }
    packages.push({
      packageFamilyName: entry.packageFamilyName,
      packageVersion: entry.packageVersion,
      mandatory: entry.mandatory,
    });
  }
  return { packages, handle: value.handle };
}

function parseProgress(value: unknown): WindowsStoreProgress | undefined {
  if (!isRecord(value)) return undefined;
  const { packageFamilyName, packageBytes, downloadedBytes, packageProgress, totalProgress } =
    value;
  const state = parseState(value.state);
  if (
    typeof packageFamilyName !== "string" ||
    typeof packageBytes !== "number" ||
    typeof downloadedBytes !== "number" ||
    typeof packageProgress !== "number" ||
    typeof totalProgress !== "number" ||
    state === undefined
  ) {
    return undefined;
  }
  return {
    packageFamilyName,
    packageBytes,
    downloadedBytes,
    packageProgress,
    totalProgress,
    state,
  };
}

function parseOutcome(value: unknown): WindowsStoreUpdateOutcome | undefined {
  if (!isRecord(value) || !Array.isArray(value.packages)) return undefined;
  const overallState = parseState(value.overallState);
  if (overallState === undefined) return undefined;
  const packages: WindowsStoreProgress[] = [];
  for (const entry of value.packages as readonly unknown[]) {
    const status = parseProgress(entry);
    if (status === undefined) return undefined;
    packages.push(status);
  }
  return { overallState, packages };
}

function parseAnswer<Value>(
  event: Record<string, unknown>,
  parse: (value: unknown) => Value | undefined,
): WindowsStoreAnswer<Value> {
  if (event.type === "canceled") return { status: "canceled" };
  if (event.type === "failed" && isHresult(event.hresult)) {
    return { status: "failed", hresult: event.hresult };
  }
  const value = event.type === "completed" ? parse(event.value) : undefined;
  return value === undefined ? UNEXPECTED : { status: "completed", value };
}

function parseCancel(hresult: unknown): WindowsStoreAnswer<WindowsStoreCancel> {
  if (hresult === S_OK) return { status: "completed", value: "asked-windows" };
  if (hresult === S_FALSE) return { status: "completed", value: "ended-without-windows" };
  return isHresult(hresult) ? { status: "failed", hresult } : UNEXPECTED;
}

function createWindowsStore(native: NativeBinding): WindowsStore {
  const call = <Value>(
    start: (listener: (event: unknown) => void) => unknown,
    parse: (value: unknown) => Value | undefined,
    reports: {
      readonly onStarted?: () => void;
      readonly onProgress?: (progress: WindowsStoreProgress) => void;
    } = {},
  ): WindowsStoreCall<Value> => {
    let running: unknown;
    const answer = new Promise<WindowsStoreAnswer<Value>>((resolve) => {
      const listener = (event: unknown): void => {
        if (!isRecord(event)) {
          resolve(UNEXPECTED);
        } else if (event.type === "started") {
          reports.onStarted?.();
        } else if (event.type === "progress") {
          const progress = parseProgress(event.value);
          if (progress !== undefined) reports.onProgress?.(progress);
        } else {
          resolve(parseAnswer(event, parse));
        }
      };
      try {
        running = start(listener);
        if (running === undefined) resolve(UNEXPECTED);
      } catch {
        resolve(UNEXPECTED);
      }
    });
    return {
      answer,
      cancel: () => parseCancel(running === undefined ? S_FALSE : native.cancel(running)),
    };
  };
  const updateCall =
    (name: NativeFunction): WindowsStoreUpdateCall =>
    (ownerWindow, updates, onProgress, onStarted) =>
      call((listener) => native[name](ownerWindow, updates.handle, listener), parseOutcome, {
        onStarted,
        onProgress,
      });
  const restartAnswer = (hresult: unknown): WindowsStoreAnswer<undefined> => {
    if (hresult === S_OK) return { status: "completed", value: undefined };
    return isHresult(hresult) ? { status: "failed", hresult } : UNEXPECTED;
  };
  return {
    getUpdates: (ownerWindow, onStarted) =>
      call((listener) => native.getUpdates(ownerWindow, listener), parseUpdates, { onStarted }),
    canSilentlyDownload: (ownerWindow) =>
      call(
        (listener) => native.canSilentlyDownload(ownerWindow, listener),
        (value) => (typeof value === "boolean" ? value : undefined),
      ),
    trySilentDownload: updateCall("trySilentDownload"),
    requestDownload: updateCall("requestDownload"),
    trySilentDownloadAndInstall: updateCall("trySilentDownloadAndInstall"),
    requestDownloadAndInstall: updateCall("requestDownloadAndInstall"),
    registerRestart: (commandLine) => restartAnswer(native.registerRestart(commandLine)),
    unregisterRestart: () => restartAnswer(native.unregisterRestart()),
    getRestartFlags: () => {
      const given = native.getRestartFlags();
      if (!isRecord(given)) return UNEXPECTED;
      return parseAnswer(given, (value) => (typeof value === "number" ? value : undefined));
    },
  };
}
export function loadWindowsStoreBinding(
  location: WindowsStoreBindingLocation,
  load: (path: string) => unknown = createRequire(import.meta.url),
): WindowsStoreLoad {
  const path = resolveWindowsStoreBindingPath(location);
  if (path === undefined) return { status: "not-available", reason: "unsupported-platform" };
  try {
    const native = load(path);
    return isNativeBinding(native)
      ? { status: "available", store: createWindowsStore(native) }
      : { status: "not-available", reason: "invalid" };
  } catch (error) {
    const missing = isRecord(error) && error.code === "MODULE_NOT_FOUND";
    return { status: "not-available", reason: missing ? "missing" : "load-failed" };
  }
}
