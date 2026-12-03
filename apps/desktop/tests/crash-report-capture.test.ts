import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CRASH_REPORT_SESSION_LIMIT,
  installCrashReportCapture,
  recordPreviousNativeCrash,
} from "../src/main/crash-report-capture.js";
import { createCrashReportStore } from "../src/main/crash-report-store.js";

const OS = { name: "macOS", version: "15" } as const;
const NOW = Date.parse("1999-03-01T08:00:30.000Z");

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "enduragent-crash-capture-"));
  roots.push(root);
  const store = createCrashReportStore({ root: join(root, "crash-reports"), now: () => NOW });
  const processEvents = new EventEmitter();
  const appEvents = new EventEmitter();
  const mainWindow = { id: "main" };
  const dispose = installCrashReportCapture({
    process: processEvents as never,
    app: appEvents as never,
    store,
    appVersion: "0.9.1",
    os: OS,
    isMainWindow: (contents) => contents === (mainWindow as never),
    now: () => NOW,
  });
  return { root, store, processEvents, appEvents, mainWindow, dispose };
}

describe("crash report capture", () => {
  it("saves a main-process error without its message and sends nothing", () => {
    const state = setup();
    const error = new TypeError("the athlete's words");
    error.stack = [
      "TypeError: the athlete's words",
      "    at syncPlan (/Users/someone/Applications/Enduragent.app/Contents/Resources/app.asar/out/main/index.js:40:2)",
    ].join("\n");
    state.processEvents.emit("uncaughtExceptionMonitor", error, "uncaughtException");
    const saved = state.store.list();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.report).toEqual({
      kind: "error",
      errorType: "TypeError",
      frames: [{ function: "syncPlan", file: "app:///main/index.js", line: 40, column: 2 }],
      appVersion: "0.9.1",
      os: OS,
      time: "1999-03-01T08:00:00.000Z",
    });
    expect(JSON.stringify(saved)).not.toContain("athlete");
    expect(JSON.stringify(saved)).not.toContain("someone");
  });

  it("saves a native report when the main window's process crashes, and ignores the rest", () => {
    const state = setup();
    state.appEvents.emit("render-process-gone", {}, state.mainWindow, { reason: "clean-exit" });
    state.appEvents.emit("render-process-gone", {}, { id: "other" }, { reason: "crashed" });
    expect(state.store.list()).toEqual([]);
    state.appEvents.emit("render-process-gone", {}, state.mainWindow, { reason: "crashed" });
    expect(state.store.list().map((entry) => entry.report.kind)).toEqual(["native"]);
  });

  it("saves the same error once and at most a few reports per launch", () => {
    const state = setup();
    const raise = (name: string, line: number): void => {
      const error = new Error("repeating");
      error.name = name;
      error.stack = `${name}: repeating\n    at tick (enduragent://app/assets/index.js:${line}:1)`;
      state.processEvents.emit("uncaughtExceptionMonitor", error, "uncaughtException");
    };
    for (let count = 0; count < 4; count += 1) raise("TypeError", 7);
    expect(state.store.list()).toHaveLength(1);
    for (let line = 1; line <= CRASH_REPORT_SESSION_LIMIT + 3; line += 1) raise("RangeError", line);
    state.appEvents.emit("render-process-gone", {}, state.mainWindow, { reason: "crashed" });
    expect(state.store.list()).toHaveLength(CRASH_REPORT_SESSION_LIMIT);
  });

  it("stops listening when disposed", () => {
    const state = setup();
    state.dispose();
    expect(state.processEvents.listenerCount("uncaughtExceptionMonitor")).toBe(0);
    expect(state.appEvents.listenerCount("render-process-gone")).toBe(0);
  });
});

describe("previous native crash", () => {
  function launch(root: string, startedAt: number) {
    return createCrashReportStore({ root: join(root, "crash-reports"), now: () => startedAt });
  }

  it("saves a native report when the last launch never ended and wrote a crash file", () => {
    const root = mkdtempSync(join(tmpdir(), "enduragent-crash-native-"));
    roots.push(root);
    const dumps = join(root, "Crashpad", "completed");
    mkdirSync(dumps, { recursive: true });
    launch(root, NOW - 60_000).beginSession("0.9.0");
    writeFileSync(join(dumps, "a.dmp"), "");
    const store = launch(root, NOW);
    recordPreviousNativeCrash({
      store,
      crashDumps: join(root, "Crashpad"),
      appVersion: "0.9.1",
      os: OS,
    });
    expect(store.list().map((entry) => [entry.report.kind, entry.report.appVersion])).toEqual([
      ["native", "0.9.0"],
    ]);
  });

  it("saves nothing after a clean quit, without a crash file, or when already saved", () => {
    const root = mkdtempSync(join(tmpdir(), "enduragent-crash-native-"));
    roots.push(root);
    const crashDumps = join(root, "Crashpad");
    mkdirSync(crashDumps, { recursive: true });
    const first = launch(root, NOW - 60_000);
    first.beginSession("0.9.0");
    first.endSession();
    writeFileSync(join(crashDumps, "a.dmp"), "");
    const second = launch(root, NOW);
    recordPreviousNativeCrash({ store: second, crashDumps, appVersion: "0.9.1", os: OS });
    expect(second.list()).toEqual([]);

    const emptyRoot = mkdtempSync(join(tmpdir(), "enduragent-crash-native-"));
    roots.push(emptyRoot);
    launch(emptyRoot, NOW - 60_000).beginSession("0.9.0");
    const third = launch(emptyRoot, NOW);
    recordPreviousNativeCrash({
      store: third,
      crashDumps: join(emptyRoot, "none"),
      appVersion: "0.9.1",
      os: OS,
    });
    expect(third.list()).toEqual([]);

    const savedRoot = mkdtempSync(join(tmpdir(), "enduragent-crash-native-"));
    roots.push(savedRoot);
    const savedDumps = join(savedRoot, "Crashpad");
    mkdirSync(savedDumps, { recursive: true });
    const crashed = launch(savedRoot, NOW - 60_000);
    crashed.beginSession("0.9.0");
    crashed.save({
      kind: "native",
      errorType: "Native crash",
      frames: [],
      appVersion: "0.9.0",
      os: OS,
      time: null,
    });
    writeFileSync(join(savedDumps, "a.dmp"), "");
    const fourth = launch(savedRoot, NOW);
    recordPreviousNativeCrash({
      store: fourth,
      crashDumps: savedDumps,
      appVersion: "0.9.1",
      os: OS,
    });
    expect(fourth.list()).toHaveLength(1);
  });
});
