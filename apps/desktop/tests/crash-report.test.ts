import { describe, expect, it } from "vitest";
import {
  CRASH_REPORT_FRAME_LIMIT,
  appFrameFile,
  crashReportFrames,
  crashReportOs,
  crashReportPreview,
  errorCrashReport,
  nativeCrashReport,
  parseCrashReport,
  stackWithoutMessage,
} from "../src/main/crash-report.js";

const MAC = { name: "macOS", version: "15" } as const;

describe("crash report frames", () => {
  it.each([
    ["enduragent://app/assets/index-3f2a.js", "app:///renderer/assets/index-3f2a.js"],
    [
      "http://127.0.0.1:5173/src/ui/chat/ChatView.tsx?t=1",
      "app:///renderer/src/ui/chat/ChatView.tsx",
    ],
    [
      "/Users/someone/Applications/Enduragent.app/Contents/Resources/app.asar/out/main/index.js",
      "app:///main/index.js",
    ],
    [
      "file:///Users/someone/Applications/Enduragent.app/Contents/Resources/app.asar/out/preload/index.cjs",
      "app:///preload/index.cjs",
    ],
    [
      "C:\\Users\\someone\\AppData\\Local\\Programs\\Enduragent\\resources\\app.asar\\out\\main\\index.js",
      "app:///main/index.js",
    ],
    [
      "/Users/someone/Applications/Enduragent.app/Contents/Resources/app.asar/node_modules/zod/index.js",
      "app:///node_modules/zod/index.js",
    ],
    ["node:internal/process/task_queues", "node:internal/process/task_queues"],
    ["<anonymous>", "<anonymous>"],
  ])("cuts %s to the app's own files", (location, expected) => {
    expect(appFrameFile(location)).toBe(expected);
  });

  it.each([
    "/Users/someone/Documents/plan-notes.js",
    "C:\\Users\\someone\\Desktop\\script.js",
    "enduragent://app/../../etc/passwd",
    "https://example.invalid/out/main/index.js?u=someone",
    "/out/main/folder with spaces/index.js",
    "http://localhost:5173/@fs/Users/someone/project/src/main.tsx",
  ])("drops a frame outside the app: %s", (location) => {
    expect(appFrameFile(location)).toBeUndefined();
  });

  it("reads only V8 frame lines, so the message never becomes a frame", () => {
    const stack = [
      "TypeError: my chat said ride 4x8 at threshold",
      "and a second line of message text",
      "    at renderWeek (enduragent://app/assets/calendar.js:12:3)",
      "    at enduragent://app/assets/index.js:1:99",
      "    at strange name! (enduragent://app/assets/index.js:1:1)",
      "    at readHome (/Users/someone/secret/home.js:3:4)",
    ].join("\n");
    expect(crashReportFrames(stack)).toEqual([
      { function: "renderWeek", file: "app:///renderer/assets/calendar.js", line: 12, column: 3 },
      { function: null, file: "app:///renderer/assets/index.js", line: 1, column: 99 },
    ]);
  });

  it("keeps at most the top frames", () => {
    const stack = Array.from(
      { length: 30 },
      (_, index) => `    at step${index} (enduragent://app/assets/index.js:${index + 1}:1)`,
    ).join("\n");
    const frames = crashReportFrames(stack);
    expect(frames).toHaveLength(CRASH_REPORT_FRAME_LIMIT);
    expect(frames[0]?.function).toBe("step0");
  });

  it("strips a message that runs over several lines", () => {
    const error = new TypeError("first line\n    at fake (enduragent://app/assets/x.js:1:1)");
    error.stack = `TypeError: first line\n    at fake (enduragent://app/assets/x.js:1:1)\n    at real (enduragent://app/assets/y.js:2:2)`;
    expect(stackWithoutMessage(error)).toBe("    at real (enduragent://app/assets/y.js:2:2)");
    expect(stackWithoutMessage({ name: "Error", message: "x", stack: undefined })).toBe("");
  });
});

describe("crash report record", () => {
  it.each([
    ["darwin", "15.4.1", { name: "macOS", version: "15" }],
    ["darwin", "26.0", { name: "macOS", version: "26" }],
    ["darwin", "garbage", { name: "macOS", version: null }],
    ["win32", "10.0.22631", { name: "Windows", version: "11" }],
    ["win32", "10.0.19045", { name: "Windows", version: "10" }],
    ["win32", "", { name: "Windows", version: null }],
    ["linux", "6.8.0", { name: "Linux", version: null }],
  ] as const)("names %s %s without the build number", (platform, version, expected) => {
    expect(crashReportOs(platform, version)).toEqual(expected);
  });

  it("keeps the error type, rounds the time to the minute and drops an odd app version", () => {
    const report = errorCrashReport({
      errorType: "TypeError",
      stack: "    at run (enduragent://app/assets/index.js:5:6)",
      appVersion: "0.9.1",
      os: MAC,
      occurredAt: Date.parse("1998-08-26T10:42:37.512Z"),
    });
    expect(report).toEqual({
      kind: "error",
      errorType: "TypeError",
      frames: [{ function: "run", file: "app:///renderer/assets/index.js", line: 5, column: 6 }],
      appVersion: "0.9.1",
      os: MAC,
      time: "1998-08-26T10:42:00.000Z",
    });
    expect(crashReportPreview(report)).toEqual({
      kind: "error",
      errorType: "TypeError",
      where: "at run (app:///renderer/assets/index.js:5:6)",
      appVersion: "0.9.1",
      os: "macOS 15",
      time: "1998-08-26T10:42:00.000Z",
    });
    const odd = errorCrashReport({
      errorType: "Error: my words",
      stack: 42,
      appVersion: "/Users/someone",
      os: MAC,
      occurredAt: 0,
    });
    expect(odd.errorType).toBe("Error");
    expect(odd.frames).toEqual([]);
    expect(odd.appVersion).toBe("unknown");
  });

  it("holds only the kind, app version and OS for a native crash", () => {
    expect(crashReportPreview(nativeCrashReport({ appVersion: "0.9.1", os: MAC }))).toEqual({
      kind: "native",
      errorType: "Native crash",
      where: "",
      appVersion: "0.9.1",
      os: "macOS 15",
      time: null,
    });
  });

  it("reads back a saved report and rejects one with a path outside the app", () => {
    const report = errorCrashReport({
      errorType: "RangeError",
      stack: "    at run (enduragent://app/assets/index.js:5:6)",
      appVersion: "0.9.1",
      os: MAC,
      occurredAt: 0,
    });
    expect(parseCrashReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
    expect(
      parseCrashReport({
        ...report,
        frames: [{ function: null, file: "/Users/someone/home.js", line: 1, column: 1 }],
      }),
    ).toBeUndefined();
    expect(parseCrashReport({ ...report, message: "extra" })).toEqual(report);
    expect(parseCrashReport({ ...report, kind: "other" })).toBeUndefined();
  });
});
