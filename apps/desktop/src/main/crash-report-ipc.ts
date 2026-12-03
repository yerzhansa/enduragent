import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  DESKTOP_CRASH_REPORT_COPY_CHANNEL,
  DESKTOP_CRASH_REPORT_DISMISS_SAVED_CHANNEL,
  DESKTOP_CRASH_REPORT_PREPARE_CHANNEL,
  DESKTOP_CRASH_REPORT_RESTART_CHANNEL,
  DESKTOP_CRASH_REPORT_SAVED_CHANNEL,
  DESKTOP_CRASH_REPORT_SEND_CHANNEL,
  DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL,
} from "./constants.js";
import {
  crashReportPreview,
  errorCrashReport,
  type CrashReport,
  type CrashReportOs,
  type CrashReportPreview,
} from "./crash-report.js";
import type { CrashReportSender, CrashReportSendOutcome } from "./crash-report-sender.js";
import type { CrashReportStore, SavedCrashReport } from "./crash-report-store.js";

export const CRASH_REPORT_STACK_LIMIT = 16_384;
export const CRASH_REPORT_COPY_LIMIT = 16_384;

type TrustedEvent = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePrepareInput(value: unknown): { readonly errorType: string; readonly stack: string } {
  if (!isRecord(value)) throw new TypeError("invalid desktop crash report request");
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== "errorType" || keys[1] !== "stack") {
    throw new TypeError("invalid desktop crash report request");
  }
  const { errorType, stack } = value;
  if (typeof errorType !== "string" || typeof stack !== "string") {
    throw new TypeError("invalid desktop crash report request");
  }
  return { errorType: errorType.slice(0, 64), stack: stack.slice(0, CRASH_REPORT_STACK_LIMIT) };
}

export function installDesktopCrashReportIpc(input: {
  readonly ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  readonly isTrusted: (event: TrustedEvent) => boolean;
  readonly store: CrashReportStore;
  readonly sender: CrashReportSender;
  readonly appVersion: string;
  readonly os: CrashReportOs;
  readonly savedBefore: number;
  readonly restart: () => void;
  readonly writeClipboard: (text: string) => void;
  readonly now?: () => number;
}): () => void {
  const now = input.now ?? Date.now;
  let windowReport: CrashReport | undefined;
  let windowSent = false;
  let offeredIds: readonly string[] = [];

  const trusted = (event: TrustedEvent, args: readonly unknown[], count: number): void => {
    if (!input.isTrusted(event)) throw new Error("untrusted desktop crash report request");
    if (args.length !== count) throw new TypeError("invalid desktop crash report request");
  };

  const offeredReports = (ids: readonly string[]): readonly SavedCrashReport[] => {
    const offered = new Set(ids);
    return input.store.list().filter((saved) => offered.has(saved.id));
  };

  const handlers = [
    [
      DESKTOP_CRASH_REPORT_PREPARE_CHANNEL,
      (
        event: IpcMainInvokeEvent,
        ...args: unknown[]
      ): { readonly preview: CrashReportPreview; readonly canSend: boolean } => {
        trusted(event, args, 1);
        const request = parsePrepareInput(args[0]);
        windowReport = errorCrashReport({
          errorType: request.errorType,
          stack: request.stack,
          appVersion: input.appVersion,
          os: input.os,
          occurredAt: now(),
        });
        windowSent = false;
        return { preview: crashReportPreview(windowReport), canSend: input.sender.configured };
      },
    ],
    [
      DESKTOP_CRASH_REPORT_SEND_CHANNEL,
      async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<CrashReportSendOutcome> => {
        trusted(event, args, 0);
        const report = windowReport;
        if (report === undefined || !input.sender.configured) return "failed";
        if (windowSent) return "sent";
        const outcome = await input.sender.send([report]);
        if (outcome === "sent" && report === windowReport) windowSent = true;
        return outcome;
      },
    ],
    [
      DESKTOP_CRASH_REPORT_COPY_CHANNEL,
      (event: IpcMainInvokeEvent, ...args: unknown[]): boolean => {
        trusted(event, args, 1);
        const text = args[0];
        if (
          typeof text !== "string" ||
          text.length === 0 ||
          text.length > CRASH_REPORT_COPY_LIMIT
        ) {
          throw new TypeError("invalid desktop crash report request");
        }
        try {
          input.writeClipboard(text);
          return true;
        } catch {
          return false;
        }
      },
    ],
    [
      DESKTOP_CRASH_REPORT_RESTART_CHANNEL,
      (event: IpcMainInvokeEvent, ...args: unknown[]): void => {
        trusted(event, args, 0);
        windowReport = undefined;
        input.restart();
      },
    ],
    [
      DESKTOP_CRASH_REPORT_SAVED_CHANNEL,
      (
        event: IpcMainInvokeEvent,
        ...args: unknown[]
      ): { readonly reports: readonly CrashReportPreview[] } => {
        trusted(event, args, 0);
        if (!input.sender.configured) return { reports: [] };
        const saved = input.store.list().filter((entry) => entry.savedAt < input.savedBefore);
        offeredIds = saved.map((entry) => entry.id);
        return { reports: saved.map((entry) => crashReportPreview(entry.report)) };
      },
    ],
    [
      DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL,
      async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<CrashReportSendOutcome> => {
        trusted(event, args, 0);
        const ids = offeredIds;
        const saved = offeredReports(ids);
        if (saved.length === 0) return "failed";
        for (const entry of saved) {
          if ((await input.sender.send([entry.report])) !== "sent") return "failed";
          input.store.remove([entry.id]);
        }
        if (offeredIds === ids) offeredIds = [];
        return "sent";
      },
    ],
    [
      DESKTOP_CRASH_REPORT_DISMISS_SAVED_CHANNEL,
      (event: IpcMainInvokeEvent, ...args: unknown[]): void => {
        trusted(event, args, 0);
        input.store.remove(offeredIds);
        offeredIds = [];
      },
    ],
  ] as const;
  for (const [channel, handler] of handlers) input.ipcMain.handle(channel, handler);
  return () => {
    for (const [channel] of handlers) input.ipcMain.removeHandler(channel);
  };
}
