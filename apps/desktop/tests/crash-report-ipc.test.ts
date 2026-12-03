import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DESKTOP_CRASH_REPORT_COPY_CHANNEL,
  DESKTOP_CRASH_REPORT_DISMISS_SAVED_CHANNEL,
  DESKTOP_CRASH_REPORT_PREPARE_CHANNEL,
  DESKTOP_CRASH_REPORT_RESTART_CHANNEL,
  DESKTOP_CRASH_REPORT_SAVED_CHANNEL,
  DESKTOP_CRASH_REPORT_SEND_CHANNEL,
  DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL,
} from "../src/main/constants.js";
import { installCrashReportCapture } from "../src/main/crash-report-capture.js";
import type { CrashReport, CrashReportPreview } from "../src/main/crash-report.js";
import { installDesktopCrashReportIpc } from "../src/main/crash-report-ipc.js";
import {
  createCrashReportSender,
  type CrashReportFetch,
  type CrashReportSender,
} from "../src/main/crash-report-sender.js";
import { createCrashReportStore } from "../src/main/crash-report-store.js";
import {
  previewFromSentryEvent,
  sentryFixtureEvent,
  startSentryFixture,
  type SentryFixture,
} from "./helpers/sentry-fixture.js";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const OS = { name: "macOS", version: "15" } as const;
const LAUNCH = Date.parse("1999-03-01T08:00:30.000Z");
const KEY = "0123456789abcdef0123456789abcdef";
const STACK = "    at renderWeek (enduragent://app/assets/calendar.js:12:3)";

const roots: string[] = [];
let fixture: SentryFixture | undefined;
afterEach(async () => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  await fixture?.close();
  fixture = undefined;
});

const fetchPort: CrashReportFetch = async (url, init) => {
  const response = await fetch(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    credentials: init.credentials,
    signal: init.signal,
  });
  return { status: response.status, headers: response.headers };
};

function setup(
  options: { readonly sender?: CrashReportSender; readonly clock?: { now: number } } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "enduragent-crash-ipc-"));
  roots.push(root);
  const clock = options.clock ?? { now: LAUNCH };
  const store = createCrashReportStore({ root, now: () => clock.now });
  const handlers = new Map<string, Handler>();
  const ipcMain = {
    handle: vi.fn((channel: string, handler: Handler) => handlers.set(channel, handler)),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  };
  const trusted = { sender: {}, senderFrame: {} };
  const sent: (readonly CrashReport[])[] = [];
  const sender: CrashReportSender = options.sender ?? {
    configured: true,
    send: vi.fn(async (reports: readonly CrashReport[]) => {
      sent.push(reports);
      return "sent" as const;
    }),
  };
  const restart = vi.fn();
  const writeClipboard = vi.fn();
  const dispose = installDesktopCrashReportIpc({
    ipcMain: ipcMain as never,
    isTrusted: (event) => event === (trusted as never),
    store,
    sender,
    appVersion: "0.9.1",
    os: OS,
    savedBefore: LAUNCH,
    restart,
    writeClipboard,
    now: () => clock.now,
  });
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (handler === undefined) throw new Error(`missing ${channel}`);
    return handler(trusted, ...args);
  };
  return {
    root,
    clock,
    store,
    handlers,
    ipcMain,
    trusted,
    sender,
    sent,
    restart,
    writeClipboard,
    dispose,
    call,
  };
}

function savedEarlier(state: ReturnType<typeof setup>, report: CrashReport, before = 60_000): void {
  const now = state.clock.now;
  state.clock.now = LAUNCH - before;
  state.store.save(report);
  state.clock.now = now;
}

const NATIVE: CrashReport = {
  kind: "native",
  errorType: "Native crash",
  frames: [],
  appVersion: "0.9.0",
  os: OS,
  time: null,
};

describe("desktop crash report IPC", () => {
  it("refuses untrusted senders and unexpected arguments", async () => {
    const state = setup();
    const handler = state.handlers.get(DESKTOP_CRASH_REPORT_SEND_CHANNEL)!;
    await expect(handler({ sender: {}, senderFrame: {} })).rejects.toThrow("untrusted");
    await expect(handler(state.trusted, "extra")).rejects.toThrow(TypeError);
    expect(() =>
      state.call(DESKTOP_CRASH_REPORT_PREPARE_CHANNEL, {
        errorType: "Error",
        stack: "",
        message: "words",
      }),
    ).toThrow(TypeError);
    expect(state.sent).toEqual([]);
    state.dispose();
    expect(state.handlers.size).toBe(0);
  });

  it("previews the window's report and sends exactly that once, on the click", async () => {
    const state = setup();
    const reply = state.call(DESKTOP_CRASH_REPORT_PREPARE_CHANNEL, {
      errorType: "TypeError",
      stack: STACK,
    });
    expect(reply).toEqual({
      preview: {
        kind: "error",
        errorType: "TypeError",
        where: "at renderWeek (app:///renderer/assets/calendar.js:12:3)",
        appVersion: "0.9.1",
        os: "macOS 15",
        time: "1999-03-01T08:00:00.000Z",
      },
      canSend: true,
    });
    expect(state.sent).toEqual([]);
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_CHANNEL)).resolves.toBe("sent");
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_CHANNEL)).resolves.toBe("sent");
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]?.[0]?.frames[0]?.file).toBe("app:///renderer/assets/calendar.js");
  });

  it("offers only reports from earlier launches and removes them once sent", async () => {
    const state = setup();
    savedEarlier(state, NATIVE);
    state.clock.now = LAUNCH + 5_000;
    state.store.save({ ...NATIVE, appVersion: "0.9.1" });
    const offered = state.call(DESKTOP_CRASH_REPORT_SAVED_CHANNEL) as { reports: unknown[] };
    expect(offered.reports).toEqual([
      {
        kind: "native",
        errorType: "Native crash",
        where: "",
        appVersion: "0.9.0",
        os: "macOS 15",
        time: null,
      },
    ]);
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL)).resolves.toBe("sent");
    expect(state.sent).toEqual([[NATIVE]]);
    expect(state.store.list().map((entry) => entry.report.appVersion)).toEqual(["0.9.1"]);
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL)).resolves.toBe("failed");
    expect(state.sent).toHaveLength(1);
  });

  it("keeps offered reports when sending fails, and deletes them on Don't send", async () => {
    const send = vi.fn(async () => "failed" as const);
    const state = setup({ sender: { configured: true, send } });
    savedEarlier(state, NATIVE);
    state.call(DESKTOP_CRASH_REPORT_SAVED_CHANNEL);
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL)).resolves.toBe("failed");
    expect(state.store.list()).toHaveLength(1);
    state.call(DESKTOP_CRASH_REPORT_DISMISS_SAVED_CHANNEL);
    expect(state.store.list()).toEqual([]);
    expect(send).toHaveBeenCalledOnce();
  });

  it("sends saved reports one at a time and stops at the first failure", async () => {
    const send = vi.fn(async (reports: readonly CrashReport[]) =>
      reports[0]?.appVersion === "0.9.0" ? ("sent" as const) : ("failed" as const),
    );
    const state = setup({ sender: { configured: true, send } });
    savedEarlier(state, NATIVE, 180_000);
    savedEarlier(state, { ...NATIVE, appVersion: "0.8.0" }, 120_000);
    savedEarlier(state, { ...NATIVE, appVersion: "0.7.0" }, 60_000);
    state.call(DESKTOP_CRASH_REPORT_SAVED_CHANNEL);
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL)).resolves.toBe("failed");
    expect(send.mock.calls.map(([reports]) => reports.map((report) => report.appVersion))).toEqual([
      ["0.9.0"],
      ["0.8.0"],
    ]);
    expect(state.store.list().map((entry) => entry.report.appVersion)).toEqual(["0.8.0", "0.7.0"]);
  });

  it("offers nothing and can't send when the build has no Sentry address", async () => {
    const send = vi.fn(async () => "sent" as const);
    const state = setup({ sender: { configured: false, send } });
    savedEarlier(state, NATIVE);
    expect(state.call(DESKTOP_CRASH_REPORT_SAVED_CHANNEL)).toEqual({ reports: [] });
    const reply = state.call(DESKTOP_CRASH_REPORT_PREPARE_CHANNEL, {
      errorType: "TypeError",
      stack: STACK,
    }) as { canSend: boolean };
    expect(reply.canSend).toBe(false);
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_CHANNEL)).resolves.toBe("failed");
    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL)).resolves.toBe("failed");
    expect(send).not.toHaveBeenCalled();
    expect(state.store.list()).toHaveLength(1);
  });

  it("copies text through the main process and restarts on request", () => {
    const state = setup();
    expect(state.call(DESKTOP_CRASH_REPORT_COPY_CHANNEL, "Error type: TypeError")).toBe(true);
    expect(state.writeClipboard).toHaveBeenCalledWith("Error type: TypeError");
    expect(() => state.call(DESKTOP_CRASH_REPORT_COPY_CHANNEL, "x".repeat(20_000))).toThrow(
      TypeError,
    );
    state.writeClipboard.mockImplementation(() => {
      throw new Error("clipboard unavailable");
    });
    expect(state.call(DESKTOP_CRASH_REPORT_COPY_CHANNEL, "again")).toBe(false);
    state.call(DESKTOP_CRASH_REPORT_RESTART_CHANNEL);
    expect(state.restart).toHaveBeenCalledOnce();
  });
});

describe("crash reports end to end in the main process", () => {
  it("sends nothing on a main-process error until the athlete clicks, then sends the preview", async () => {
    fixture = await startSentryFixture();
    const clock = { now: LAUNCH - 60_000 };
    const sender = createCrashReportSender({ dsn: fixture.dsn(KEY), fetch: fetchPort });
    const state = setup({ sender, clock });
    const processEvents = new EventEmitter();
    const stopCapture = installCrashReportCapture({
      process: processEvents as never,
      app: new EventEmitter() as never,
      store: state.store,
      appVersion: "0.9.0",
      os: OS,
      isMainWindow: () => true,
      now: () => clock.now,
    });
    const error = new RangeError("ride notes the athlete typed");
    error.stack = `RangeError: ride notes the athlete typed\n    at syncPlan (/Users/someone/Enduragent.app/Contents/Resources/app.asar/out/main/index.js:40:2)`;
    processEvents.emit("uncaughtExceptionMonitor", error, "uncaughtException");
    stopCapture();

    clock.now = LAUNCH + 1_000;
    const { reports } = state.call(DESKTOP_CRASH_REPORT_SAVED_CHANNEL) as {
      reports: readonly CrashReportPreview[];
    };
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fixture.requests).toEqual([]);

    await expect(state.call(DESKTOP_CRASH_REPORT_SEND_SAVED_CHANNEL)).resolves.toBe("sent");
    expect(fixture.requests).toHaveLength(1);
    expect(reports).toEqual([previewFromSentryEvent(sentryFixtureEvent(fixture.requests[0]!))]);
    expect(fixture.requests[0]!.body).not.toContain("athlete");
    expect(fixture.requests[0]!.body).not.toContain("someone");
  });
});
