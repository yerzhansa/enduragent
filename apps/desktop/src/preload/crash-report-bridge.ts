import type { IpcRenderer } from "electron";
import {
  DESKTOP_CRASH_REPORT_COPY_CHANNEL,
  DESKTOP_CRASH_REPORT_DISMISS_SAVED_CHANNEL,
  DESKTOP_CRASH_REPORT_PREPARE_CHANNEL,
  DESKTOP_CRASH_REPORT_RESTART_CHANNEL,
  DESKTOP_CRASH_REPORT_SAVED_CHANNEL,
  DESKTOP_CRASH_REPORT_SEND_CHANNEL,
  DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL,
} from "../main/constants.js";
import type { CrashReportPreview } from "../main/crash-report.js";
import { exactKeys, record } from "./shape.js";

type SendOutcome = "sent" | "failed";

function text(value: unknown, maximumLength: number): value is string {
  return typeof value === "string" && value.length <= maximumLength;
}

export function parseCrashReportPreview(value: unknown): CrashReportPreview {
  if (
    !record(value) ||
    !exactKeys(value, ["kind", "errorType", "where", "appVersion", "os", "time"]) ||
    (value.kind !== "error" && value.kind !== "native") ||
    !text(value.errorType, 64) ||
    !text(value.where, 8_192) ||
    !text(value.appVersion, 64) ||
    !text(value.os, 32) ||
    (value.time !== null && (!text(value.time, 32) || Number.isNaN(Date.parse(value.time))))
  ) {
    throw new TypeError();
  }
  return Object.freeze({
    kind: value.kind,
    errorType: value.errorType,
    where: value.where,
    appVersion: value.appVersion,
    os: value.os,
    time: value.time as string | null,
  });
}

function outcome(value: unknown): SendOutcome {
  if (value !== "sent" && value !== "failed") throw new TypeError();
  return value;
}

function noArguments(args: readonly unknown[]): void {
  if (args.length !== 0) throw new TypeError();
}

export function createCrashReportBridge(ipcRenderer: Pick<IpcRenderer, "invoke">) {
  return {
    prepareCrashReport: async (input: unknown, ...args: unknown[]) => {
      noArguments(args);
      if (
        !record(input) ||
        !exactKeys(input, ["errorType", "stack"]) ||
        typeof input.errorType !== "string" ||
        typeof input.stack !== "string"
      ) {
        throw new TypeError();
      }
      const reply: unknown = await ipcRenderer.invoke(DESKTOP_CRASH_REPORT_PREPARE_CHANNEL, {
        errorType: input.errorType,
        stack: input.stack,
      });
      if (
        !record(reply) ||
        !exactKeys(reply, ["canSend", "preview"]) ||
        typeof reply.canSend !== "boolean"
      ) {
        throw new TypeError();
      }
      return Object.freeze({
        preview: parseCrashReportPreview(reply.preview),
        canSend: reply.canSend,
      });
    },
    sendCrashReport: async (...args: unknown[]) => {
      noArguments(args);
      return outcome(await ipcRenderer.invoke(DESKTOP_CRASH_REPORT_SEND_CHANNEL));
    },
    copyCrashReport: async (value: unknown, ...args: unknown[]) => {
      noArguments(args);
      if (typeof value !== "string") throw new TypeError();
      return (await ipcRenderer.invoke(DESKTOP_CRASH_REPORT_COPY_CHANNEL, value)) === true;
    },
    restartAfterCrash: async (...args: unknown[]) => {
      noArguments(args);
      await ipcRenderer.invoke(DESKTOP_CRASH_REPORT_RESTART_CHANNEL);
    },
    savedCrashReports: async (...args: unknown[]) => {
      noArguments(args);
      const reply: unknown = await ipcRenderer.invoke(DESKTOP_CRASH_REPORT_SAVED_CHANNEL);
      if (!record(reply) || !exactKeys(reply, ["reports"]) || !Array.isArray(reply.reports)) {
        throw new TypeError();
      }
      return Object.freeze({
        reports: Object.freeze(reply.reports.map(parseCrashReportPreview)),
      });
    },
    sendSavedCrashReports: async (...args: unknown[]) => {
      noArguments(args);
      return outcome(await ipcRenderer.invoke(DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL));
    },
    dismissSavedCrashReports: async (...args: unknown[]) => {
      noArguments(args);
      await ipcRenderer.invoke(DESKTOP_CRASH_REPORT_DISMISS_SAVED_CHANNEL);
    },
  };
}
