import { exactKeys, record } from "./shape.js";

const STABLE_VERSION_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export interface PreloadUpdateDownloadProgress {
  readonly percent: number;
  readonly transferredBytes: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
}

export type PreloadUpdateState =
  | { readonly status: "disabled" | "store-managed" | "idle" | "checking" | "current" }
  | {
      readonly status: "available";
      readonly version?: string;
      readonly notice?: "not-started" | "download-failed" | "not-installed";
    }
  | {
      readonly status: "asking-store" | "asking-permission" | "asking-restart";
      readonly version?: string;
    }
  | {
      readonly status: "downloading";
      readonly version?: string;
      readonly progress?: PreloadUpdateDownloadProgress;
      readonly afterClick?: true;
    }
  | { readonly status: "preparing"; readonly version: string }
  | {
      readonly status: "downloaded";
      readonly version?: string;
      readonly notice?: "not-started" | "not-installed";
      readonly store?: true;
    }
  | { readonly status: "installing"; readonly version: string }
  | {
      readonly status: "installing";
      readonly version?: string;
      readonly installCall: "silent" | "window";
    }
  | { readonly status: "restart-required"; readonly stage: "check" | "download" }
  | { readonly status: "failed"; readonly stage: "check" | "download" | "install" };

function isStableVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 64 &&
    value.trim() === value &&
    STABLE_VERSION_RE.test(value)
  );
}

function parseUpdateDownloadProgress(value: unknown): PreloadUpdateDownloadProgress {
  if (
    !record(value) ||
    !exactKeys(value, ["percent", "transferredBytes", "totalBytes", "bytesPerSecond"]) ||
    !Number.isSafeInteger(value.percent) ||
    !Number.isSafeInteger(value.transferredBytes) ||
    !Number.isSafeInteger(value.totalBytes) ||
    !Number.isSafeInteger(value.bytesPerSecond)
  ) {
    throw new TypeError();
  }
  const percent = value.percent as number;
  const transferredBytes = value.transferredBytes as number;
  const totalBytes = value.totalBytes as number;
  const bytesPerSecond = value.bytesPerSecond as number;
  if (
    percent < 0 ||
    percent > 100 ||
    totalBytes < 1 ||
    transferredBytes < 0 ||
    transferredBytes > totalBytes ||
    bytesPerSecond < 0
  ) {
    throw new TypeError();
  }
  return { percent, transferredBytes, totalBytes, bytesPerSecond };
}

function onlyFields(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): void {
  const present = optional.filter((key) => Object.hasOwn(value, key));
  if (!exactKeys(value, [...required, ...present])) throw new TypeError();
}

function oneOf<Known extends string>(value: unknown, known: readonly Known[]): Known {
  const found = known.find((candidate) => candidate === value);
  if (found === undefined) throw new TypeError();
  return found;
}

function parseVersion(value: unknown): string {
  if (!isStableVersion(value)) throw new TypeError();
  return value;
}

function parseOptionalVersion(value: Record<string, unknown>): { readonly version?: string } {
  return Object.hasOwn(value, "version") ? { version: parseVersion(value.version) } : {};
}

function parseOptionalNotice<Notice extends string>(
  value: Record<string, unknown>,
  known: readonly Notice[],
): { readonly notice?: Notice } {
  return Object.hasOwn(value, "notice") ? { notice: oneOf(value.notice, known) } : {};
}

export function parseUpdateState(value: unknown): PreloadUpdateState {
  if (!record(value)) throw new TypeError();
  const { status } = value;
  switch (status) {
    case "disabled":
    case "store-managed":
    case "idle":
    case "checking":
    case "current":
      onlyFields(value, ["status"]);
      return { status };
    case "available":
      onlyFields(value, ["status"], ["version", "notice"]);
      return {
        status,
        ...parseOptionalVersion(value),
        ...parseOptionalNotice(value, ["not-started", "download-failed", "not-installed"]),
      };
    case "asking-store":
    case "asking-permission":
    case "asking-restart":
      onlyFields(value, ["status"], ["version"]);
      return { status, ...parseOptionalVersion(value) };
    case "downloading":
      onlyFields(value, ["status"], ["version", "progress", "afterClick"]);
      if (Object.hasOwn(value, "afterClick") && value.afterClick !== true) throw new TypeError();
      return {
        status,
        ...parseOptionalVersion(value),
        ...(Object.hasOwn(value, "progress")
          ? { progress: parseUpdateDownloadProgress(value.progress) }
          : {}),
        ...(value.afterClick === true ? { afterClick: true } : {}),
      };
    case "preparing":
      onlyFields(value, ["status", "version"]);
      return { status, version: parseVersion(value.version) };
    case "downloaded":
      onlyFields(value, ["status"], ["version", "notice", "store"]);
      if (Object.hasOwn(value, "store") && value.store !== true) throw new TypeError();
      return {
        status,
        ...parseOptionalVersion(value),
        ...parseOptionalNotice(value, ["not-started", "not-installed"]),
        ...(value.store === true ? { store: true } : {}),
      };
    case "installing":
      if (!Object.hasOwn(value, "installCall")) {
        onlyFields(value, ["status", "version"]);
        return { status, version: parseVersion(value.version) };
      }
      onlyFields(value, ["status", "installCall"], ["version"]);
      return {
        status,
        ...parseOptionalVersion(value),
        installCall: oneOf(value.installCall, ["silent", "window"]),
      };
    case "restart-required":
      onlyFields(value, ["status", "stage"]);
      return { status, stage: oneOf(value.stage, ["check", "download"]) };
    case "failed":
      onlyFields(value, ["status", "stage"]);
      return { status, stage: oneOf(value.stage, ["check", "download", "install"]) };
    default:
      throw new TypeError();
  }
}
