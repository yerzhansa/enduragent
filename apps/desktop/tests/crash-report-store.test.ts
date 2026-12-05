import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { nativeCrashReport } from "../src/main/crash-report.js";
import {
  CRASH_REPORT_STORE_LIMIT,
  CRASH_REPORT_TTL_MS,
  crashDumpWrittenSince,
  createCrashReportStore,
} from "../src/main/crash-report-store.js";

const START = Date.parse("1999-03-01T08:00:00.000Z");
const REPORT = nativeCrashReport({ appVersion: "0.9.1", os: { name: "macOS", version: "15" } });

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "enduragent-crash-store-"));
  roots.push(root);
  return root;
}

function store(root: string, clock: { now: number }) {
  let next = 0;
  return createCrashReportStore({
    root: join(root, "crash-reports"),
    now: () => clock.now,
    createId: () => `00000000-0000-4000-8000-${String(next++).padStart(12, "0")}`,
  });
}

describe("crash report store", () => {
  it("saves privately, lists oldest first and removes by id", () => {
    const root = tempRoot();
    const clock = { now: START };
    const reports = store(root, clock);
    reports.save(REPORT);
    clock.now += 1_000;
    reports.save(REPORT);
    const listed = reports.list();
    expect(listed.map((entry) => entry.savedAt)).toEqual([START, START + 1_000]);
    expect(listed[0]?.report).toEqual(REPORT);
    if (process.platform !== "win32") {
      const file = join(root, "crash-reports", `${listed[0]?.id}.json`);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    reports.remove([listed[0]!.id, "../../escape"]);
    expect(reports.list().map((entry) => entry.id)).toEqual([listed[1]?.id]);
  });

  it("deletes reports after 30 days and keeps only the newest ones", () => {
    const root = tempRoot();
    const clock = { now: START };
    const reports = store(root, clock);
    reports.save(REPORT);
    clock.now += CRASH_REPORT_TTL_MS;
    expect(reports.list()).toEqual([]);
    for (let index = 0; index < CRASH_REPORT_STORE_LIMIT + 3; index += 1) {
      clock.now += 1;
      reports.save(REPORT);
    }
    const listed = reports.list();
    expect(listed).toHaveLength(CRASH_REPORT_STORE_LIMIT);
    expect(listed[0]?.savedAt).toBe(START + CRASH_REPORT_TTL_MS + 4);
    expect(readdirSync(join(root, "crash-reports"))).toHaveLength(CRASH_REPORT_STORE_LIMIT);
  });

  it("deletes a report it can't read instead of offering it", () => {
    const root = tempRoot();
    const clock = { now: START };
    const reports = store(root, clock);
    const folder = join(root, "crash-reports");
    mkdirSync(folder, { recursive: true });
    const id = "00000000-0000-4000-8000-00000000ffff";
    writeFileSync(
      join(folder, `${id}.json`),
      JSON.stringify({
        schemaVersion: 1,
        savedAt: START,
        report: {
          ...REPORT,
          kind: "error",
          errorType: "Error",
          frames: [{ file: "/Users/someone/a.js" }],
        },
      }),
    );
    writeFileSync(join(folder, "00000000-0000-4000-8000-00000000fffe.json"), "{not json");
    expect(reports.list()).toEqual([]);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("returns the previous launch only when it never ended", () => {
    const root = tempRoot();
    const clock = { now: START };
    const reports = store(root, clock);
    expect(reports.beginSession("0.9.0")).toBeUndefined();
    clock.now += 5_000;
    expect(reports.beginSession("0.9.1")).toEqual({ startedAt: START, appVersion: "0.9.0" });
    reports.endSession();
    expect(reports.beginSession("0.9.1")).toBeUndefined();
  });

  it("can't fail the caller when the folder can't be written", () => {
    const root = tempRoot();
    writeFileSync(join(root, "crash-reports"), "a file where the folder should be");
    const reports = store(root, { now: START });
    expect(() => reports.save(REPORT)).not.toThrow();
    expect(reports.list()).toEqual([]);
    expect(reports.beginSession("0.9.1")).toBeUndefined();
  });
});

describe("crash dumps", () => {
  it("finds a crash file written since a time, in nested folders", () => {
    const root = tempRoot();
    const nested = join(root, "completed");
    mkdirSync(nested, { recursive: true });
    const dump = join(nested, "a.dmp");
    writeFileSync(dump, "");
    const seconds = START / 1_000;
    utimesSync(dump, seconds, seconds);
    writeFileSync(join(root, "settings.dat"), "");
    expect(crashDumpWrittenSince(root, START - 1_000)).toBe(true);
    expect(crashDumpWrittenSince(root, START + 1_000)).toBe(false);
    expect(crashDumpWrittenSince(join(root, "missing"), 0)).toBe(false);
  });
});
