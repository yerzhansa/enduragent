import type { Event } from "@sentry/core";

export interface CrashReport {
  readonly kind: "error" | "native";
  readonly errorType: string;
  readonly frames: readonly CrashReportFrame[];
  readonly appVersion: string;
  readonly os: CrashReportOs;
  readonly time: string | null;
}

export interface CrashReportFrame {
  readonly function: string | null;
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface CrashReportOs {
  readonly name: "macOS" | "Windows" | "Linux";
  readonly version: string | null;
}

export interface CrashReportPreview {
  readonly kind: "error" | "native";
  readonly errorType: string;
  readonly where: string;
  readonly appVersion: string;
  readonly os: string;
  readonly time: string | null;
}

export const NATIVE_CRASH_ERROR_TYPE = "Native crash";
export const CRASH_REPORT_FRAME_LIMIT = 12;
export const CRASH_REPORT_SDK_NAME = "sentry.javascript.core";

const ERROR_TYPE = /^[A-Za-z_$][\w$.]{0,63}$/u;
const FUNCTION_NAME = /^[\w$.<>[\] ]{1,120}$/u;
const APP_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,40})?$/u;
const FRAME_WITH_FUNCTION = /^\s*at (.+?) \((.+):(\d+):(\d+)\)$/u;
const FRAME_WITHOUT_FUNCTION = /^\s*at (.+):(\d+):(\d+)$/u;
const SAFE_APP_PATH = /^[\w@$.+~-]+(?:\/[\w@$.+~-]+)*$/u;
const RENDERER_ORIGINS = ["enduragent://app/", "http://127.0.0.1:5173/", "http://localhost:5173/"];
const OUTPUT_FOLDERS = ["main", "preload", "renderer"] as const;

function minuteIso(epochMs: number): string {
  return new Date(Math.floor(epochMs / 60_000) * 60_000).toISOString();
}

function safeErrorType(value: unknown): string {
  return typeof value === "string" && ERROR_TYPE.test(value) ? value : "Error";
}

function safeRelative(path: string): string | undefined {
  const trimmed = path.replace(/^\/+/u, "");
  if (trimmed.length === 0 || trimmed.length > 200) return undefined;
  if (!SAFE_APP_PATH.test(trimmed)) return undefined;
  const segments = trimmed.split("/");
  if (segments[0] === "@fs" || segments.some((segment) => segment === "." || segment === "..")) {
    return undefined;
  }
  return trimmed;
}

export function appFrameFile(location: string): string | undefined {
  if (location === "<anonymous>" || location === "native") return "<anonymous>";
  if (/^node:[\w/]+$/u.test(location)) return location;
  for (const origin of RENDERER_ORIGINS) {
    if (location.startsWith(origin)) {
      const path = safeRelative(location.slice(origin.length).split(/[?#]/u)[0] ?? "");
      return path === undefined ? undefined : `app:///renderer/${path}`;
    }
  }
  let path = location.split(/[?#]/u)[0] ?? "";
  if (path.startsWith("file://")) path = path.slice("file://".length);
  path = path.replaceAll("\\", "/");
  if (!path.startsWith("/") && !/^[A-Za-z]:\//u.test(path)) return undefined;
  const modules = path.lastIndexOf("/node_modules/");
  if (modules !== -1) {
    const rest = safeRelative(path.slice(modules + "/node_modules/".length));
    return rest === undefined ? undefined : `app:///node_modules/${rest}`;
  }
  for (const folder of OUTPUT_FOLDERS) {
    const marker = `/out/${folder}/`;
    const index = path.lastIndexOf(marker);
    if (index !== -1) {
      const rest = safeRelative(path.slice(index + marker.length));
      return rest === undefined ? undefined : `app:///${folder}/${rest}`;
    }
  }
  return undefined;
}

function frameNumber(value: string): number | undefined {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 && number <= 10_000_000 ? number : undefined;
}

export function crashReportFrames(stack: string): readonly CrashReportFrame[] {
  const frames: CrashReportFrame[] = [];
  for (const line of stack.split(/\r?\n/u)) {
    if (frames.length >= CRASH_REPORT_FRAME_LIMIT) break;
    const withFunction = FRAME_WITH_FUNCTION.exec(line);
    const withoutFunction = withFunction === null ? FRAME_WITHOUT_FUNCTION.exec(line) : null;
    const name = withFunction?.[1];
    const location = withFunction?.[2] ?? withoutFunction?.[1];
    const lineNumber = frameNumber(withFunction?.[3] ?? withoutFunction?.[2] ?? "");
    const column = frameNumber(withFunction?.[4] ?? withoutFunction?.[3] ?? "");
    if (location === undefined || lineNumber === undefined || column === undefined) continue;
    if (name !== undefined && !FUNCTION_NAME.test(name)) continue;
    const file = appFrameFile(location);
    if (file === undefined) continue;
    frames.push({ function: name ?? null, file, line: lineNumber, column });
  }
  return frames;
}

export interface ErrorFields {
  readonly name?: unknown;
  readonly message?: unknown;
  readonly stack?: unknown;
}

export function readErrorFields(error: unknown): ErrorFields {
  if (typeof error !== "object" || error === null) return {};
  try {
    const { name, message, stack } = error as ErrorFields;
    return { name, message, stack };
  } catch {
    return {};
  }
}

export function stackWithoutMessage(error: ErrorFields): string {
  if (typeof error.stack !== "string") return "";
  const name = typeof error.name === "string" ? error.name : "Error";
  const message = typeof error.message === "string" ? error.message : "";
  const head = message.length === 0 ? name : `${name}: ${message}`;
  const stack = error.stack.startsWith(head) ? error.stack.slice(head.length) : error.stack;
  const firstFrame = stack.search(/^[ \t]*at /mu);
  return firstFrame === -1 ? "" : stack.slice(firstFrame);
}

export function crashReportOs(platform: NodeJS.Platform, systemVersion: string): CrashReportOs {
  if (platform === "darwin") {
    const major = systemVersion.split(".")[0] ?? "";
    return { name: "macOS", version: /^\d{1,3}$/u.test(major) ? major : null };
  }
  if (platform === "win32") {
    const build = Number(systemVersion.split(".")[2]);
    if (!Number.isSafeInteger(build)) return { name: "Windows", version: null };
    return { name: "Windows", version: build >= 22_000 ? "11" : "10" };
  }
  return { name: "Linux", version: null };
}

export function safeAppVersion(value: string): string {
  return APP_VERSION.test(value) ? value : "unknown";
}

export function errorCrashReport(input: {
  readonly errorType: unknown;
  readonly stack: unknown;
  readonly appVersion: string;
  readonly os: CrashReportOs;
  readonly occurredAt: number;
}): CrashReport {
  return {
    kind: "error",
    errorType: safeErrorType(input.errorType),
    frames: typeof input.stack === "string" ? crashReportFrames(input.stack) : [],
    appVersion: safeAppVersion(input.appVersion),
    os: input.os,
    time: minuteIso(input.occurredAt),
  };
}

export function nativeCrashReport(input: {
  readonly appVersion: string;
  readonly os: CrashReportOs;
}): CrashReport {
  return {
    kind: "native",
    errorType: NATIVE_CRASH_ERROR_TYPE,
    frames: [],
    appVersion: safeAppVersion(input.appVersion),
    os: input.os,
    time: null,
  };
}

export function crashReportFrameLine(frame: CrashReportFrame): string {
  const location = `${frame.file}:${frame.line}:${frame.column}`;
  return frame.function === null ? `at ${location}` : `at ${frame.function} (${location})`;
}

export function crashReportOsLabel(os: CrashReportOs): string {
  return os.version === null ? os.name : `${os.name} ${os.version}`;
}

export function crashReportPreview(report: CrashReport): CrashReportPreview {
  return {
    kind: report.kind,
    errorType: report.errorType,
    where: report.frames.map(crashReportFrameLine).join("\n"),
    appVersion: report.appVersion,
    os: crashReportOsLabel(report.os),
    time: report.time,
  };
}

export function crashReportSentryEvent(
  report: CrashReport,
  eventId: string,
  sdkVersion: string,
): Event {
  const frames = [...report.frames].reverse().map((frame) => ({
    ...(frame.function === null ? {} : { function: frame.function }),
    filename: frame.file,
    lineno: frame.line,
    colno: frame.column,
  }));
  return {
    event_id: eventId,
    platform: "node",
    level: "fatal",
    release: report.appVersion,
    ...(report.time === null ? {} : { timestamp: Date.parse(report.time) / 1_000 }),
    exception: {
      values: [
        {
          type: report.errorType,
          ...(frames.length === 0 ? {} : { stacktrace: { frames } }),
        },
      ],
    },
    contexts: {
      os: {
        name: report.os.name,
        ...(report.os.version === null ? {} : { version: report.os.version }),
      },
      app: { app_version: report.appVersion },
    },
    sdk: {
      name: CRASH_REPORT_SDK_NAME,
      version: sdkVersion,
      settings: { infer_ip: "never" },
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReportFrameFile(file: unknown): file is string {
  if (typeof file !== "string") return false;
  if (file === "<anonymous>" || /^node:[\w/]+$/u.test(file)) return true;
  return file.startsWith("app:///") && safeRelative(file.slice("app:///".length)) !== undefined;
}

function parseFrame(value: unknown): CrashReportFrame | undefined {
  if (!isRecord(value)) return undefined;
  const { function: name, file, line, column } = value;
  if (name !== null && (typeof name !== "string" || !FUNCTION_NAME.test(name))) return undefined;
  if (!isReportFrameFile(file)) return undefined;
  if (typeof line !== "number" || frameNumber(String(line)) === undefined) return undefined;
  if (typeof column !== "number" || frameNumber(String(column)) === undefined) return undefined;
  return { function: name, file, line, column };
}

export function parseCrashReport(value: unknown): CrashReport | undefined {
  if (!isRecord(value)) return undefined;
  const { kind, errorType, frames, appVersion, os, time } = value;
  if (kind !== "error" && kind !== "native") return undefined;
  if (typeof errorType !== "string") return undefined;
  if (kind === "native" ? errorType !== NATIVE_CRASH_ERROR_TYPE : !ERROR_TYPE.test(errorType)) {
    return undefined;
  }
  if (!Array.isArray(frames) || frames.length > CRASH_REPORT_FRAME_LIMIT) return undefined;
  const parsedFrames = frames.map(parseFrame);
  if (parsedFrames.some((frame) => frame === undefined)) return undefined;
  if (kind === "native" && parsedFrames.length > 0) return undefined;
  if (typeof appVersion !== "string" || safeAppVersion(appVersion) !== appVersion) {
    if (appVersion !== "unknown") return undefined;
  }
  if (!isRecord(os)) return undefined;
  if (os.name !== "macOS" && os.name !== "Windows" && os.name !== "Linux") return undefined;
  if (os.version !== null && (typeof os.version !== "string" || !/^\d{1,3}$/u.test(os.version))) {
    return undefined;
  }
  if (
    kind === "native"
      ? time !== null
      : typeof time !== "string" || minuteIso(Date.parse(time)) !== time
  ) {
    return undefined;
  }
  return {
    kind,
    errorType,
    frames: parsedFrames as CrashReportFrame[],
    appVersion: appVersion as string,
    os: { name: os.name, version: os.version as string | null },
    time: time as string | null,
  };
}
