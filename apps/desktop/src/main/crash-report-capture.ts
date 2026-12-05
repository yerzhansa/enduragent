import type { App, RenderProcessGoneDetails, WebContents } from "electron";
import {
  errorCrashReport,
  nativeCrashReport,
  readErrorFields,
  stackWithoutMessage,
  type CrashReport,
  type CrashReportOs,
} from "./crash-report.js";
import { crashDumpWrittenSince, type CrashReportStore } from "./crash-report-store.js";

const NATIVE_WINDOW_REASONS: ReadonlySet<RenderProcessGoneDetails["reason"]> = new Set([
  "crashed",
  "oom",
  "abnormal-exit",
  "launch-failed",
  "integrity-failure",
]);

export const CRASH_REPORT_SESSION_LIMIT = 5;

export interface CrashReportCaptureProcess {
  on(event: "uncaughtExceptionMonitor", listener: (error: unknown) => void): unknown;
  off(event: "uncaughtExceptionMonitor", listener: (error: unknown) => void): unknown;
}

export function installCrashReportCapture(input: {
  readonly process: CrashReportCaptureProcess;
  readonly app: Pick<App, "on" | "off">;
  readonly store: CrashReportStore;
  readonly appVersion: string;
  readonly os: CrashReportOs;
  readonly isMainWindow: (contents: WebContents) => boolean;
  readonly now?: () => number;
}): () => void {
  const now = input.now ?? Date.now;
  const savedThisSession = new Set<string>();
  const save = (report: CrashReport): void => {
    const key = JSON.stringify([report.kind, report.errorType, report.frames]);
    if (savedThisSession.has(key) || savedThisSession.size >= CRASH_REPORT_SESSION_LIMIT) return;
    savedThisSession.add(key);
    input.store.save(report);
  };
  const onMainError = (error: unknown): void => {
    const fields = readErrorFields(error);
    save(
      errorCrashReport({
        errorType: fields.name,
        stack: stackWithoutMessage(fields),
        appVersion: input.appVersion,
        os: input.os,
        occurredAt: now(),
      }),
    );
  };
  const onWindowGone = (
    _event: unknown,
    contents: WebContents,
    details: RenderProcessGoneDetails,
  ): void => {
    if (!NATIVE_WINDOW_REASONS.has(details.reason) || !input.isMainWindow(contents)) return;
    save(nativeCrashReport({ appVersion: input.appVersion, os: input.os }));
  };
  input.process.on("uncaughtExceptionMonitor", onMainError);
  input.app.on("render-process-gone", onWindowGone);
  return () => {
    input.process.off("uncaughtExceptionMonitor", onMainError);
    input.app.off("render-process-gone", onWindowGone);
  };
}

export function recordPreviousNativeCrash(input: {
  readonly store: CrashReportStore;
  readonly crashDumps: string;
  readonly appVersion: string;
  readonly os: CrashReportOs;
}): void {
  const previous = input.store.beginSession(input.appVersion);
  if (previous === undefined) return;
  if (!crashDumpWrittenSince(input.crashDumps, previous.startedAt)) return;
  const alreadySaved = input.store
    .list()
    .some((saved) => saved.report.kind === "native" && saved.savedAt >= previous.startedAt);
  if (alreadySaved) return;
  input.store.save(
    nativeCrashReport({ appVersion: previous.appVersion, os: input.os }),
    previous.startedAt,
  );
}
