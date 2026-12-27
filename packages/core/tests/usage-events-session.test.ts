import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { USAGE_EVENT_SESSION_ID_PATTERN } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import { createAppUpdateTracker, usageLastVersionFile } from "../src/usage-events/app-update.js";
import {
  createUsageDayMark,
  localUsageDay,
  usageDayMarkFile,
} from "../src/usage-events/day-mark.js";
import { usageEventSystem } from "../src/usage-events/desktop.js";
import {
  currentUsageSessionId,
  newUsageSessionId,
  USAGE_SESSION_IDLE_MS,
  USAGE_SESSION_MAX_MS,
  usageSessionFile,
} from "../src/usage-events/session-id.js";

const roots: string[] = [];
const START = Date.UTC(2026, 11, 27, 9, 0, 0);

function root(): string {
  const directory = mkdtempSync(join(tmpdir(), "usage-session-"));
  roots.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of roots.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("usage session id", () => {
  it("is a UUIDv7 that carries the time it was made and no other fact", () => {
    const id = newUsageSessionId(START, new Uint8Array(10).fill(0xab));
    expect(id).toMatch(USAGE_EVENT_SESSION_ID_PATTERN);
    expect(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toBe(START);
    expect(newUsageSessionId(START)).not.toBe(newUsageSessionId(START));
  });

  it("stays the same while the app is in use, for every process of one surface", () => {
    const directory = root();
    const first = currentUsageSessionId(directory, "desktop", START);
    expect(first).toMatch(USAGE_EVENT_SESSION_ID_PATTERN);
    expect(currentUsageSessionId(directory, "desktop", START + 5_000)).toBe(first);
    expect(currentUsageSessionId(directory, "desktop", START + USAGE_SESSION_IDLE_MS - 1)).toBe(
      first,
    );
    expect(currentUsageSessionId(directory, "telegram-desktop", START)).not.toBe(first);
  });

  it("starts a new session after 30 minutes without an event", () => {
    const directory = root();
    const first = currentUsageSessionId(directory, "desktop", START);
    const later = START + USAGE_SESSION_IDLE_MS;
    expect(currentUsageSessionId(directory, "desktop", later)).not.toBe(first);
  });

  it("starts a new session before one grows past a day", () => {
    const directory = root();
    const first = currentUsageSessionId(directory, "desktop", START);
    let now = START;
    while (now - START < USAGE_SESSION_MAX_MS - 10 * 60_000) {
      now += 10 * 60_000;
      expect(currentUsageSessionId(directory, "desktop", now)).toBe(first);
    }
    expect(currentUsageSessionId(directory, "desktop", now + 10 * 60_000)).not.toBe(first);
  });

  it("replaces an unreadable or tampered file", () => {
    const directory = root();
    writeFileSync(
      join(directory, usageSessionFile("desktop")),
      JSON.stringify({ id: "the athlete's name", startedAt: START, lastUsedAt: START }),
    );
    const id = currentUsageSessionId(directory, "desktop", START + 1);
    expect(id).toMatch(USAGE_EVENT_SESSION_ID_PATTERN);
    expect(readFileSync(join(directory, usageSessionFile("desktop")), "utf8")).not.toContain(
      "athlete",
    );
  });

  it("sends no session id when the folder cannot be written", () => {
    const directory = root();
    const file = join(directory, "a-file");
    writeFileSync(file, "x");
    expect(currentUsageSessionId(join(file, "below"), "desktop", START)).toBeUndefined();
  });
});

describe("app update tracker", () => {
  const tracker = (directory: string, appVersion: string, unmarkedHow?: "store" | "other") =>
    createAppUpdateTracker({ directory, surface: "desktop", appVersion, unmarkedHow });

  it("says nothing on a first run and nothing while the version is the same", () => {
    const directory = root();
    expect(tracker(directory, "0.16.2").eventsAtStart()).toEqual([]);
    expect(tracker(directory, "0.16.2").eventsAtStart()).toEqual([]);
  });

  it("reports an update once, with the version it came from", () => {
    const directory = root();
    tracker(directory, "0.16.2").eventsAtStart();
    expect(tracker(directory, "0.17.0").eventsAtStart()).toEqual([
      { name: "app_updated", properties: { from_version: "0.16.2", how: "other" } },
    ]);
    expect(tracker(directory, "0.17.0").eventsAtStart()).toEqual([]);
  });

  it("says how the update was installed", () => {
    const store = root();
    tracker(store, "0.16.2", "store").eventsAtStart();
    expect(tracker(store, "0.17.0", "store").eventsAtStart()).toEqual([
      { name: "app_updated", properties: { from_version: "0.16.2", how: "store" } },
    ]);

    const onQuit = root();
    const old = tracker(onQuit, "0.16.2");
    old.eventsAtStart();
    old.expect("0.17.0", "on-quit");
    expect(tracker(onQuit, "0.17.0").eventsAtStart()).toEqual([
      { name: "app_updated", properties: { from_version: "0.16.2", how: "on-quit" } },
    ]);

    const button = root();
    const pressed = tracker(button, "0.16.2");
    pressed.eventsAtStart();
    pressed.expect("0.17.0", "on-quit");
    pressed.expect("0.17.0", "restart-button");
    pressed.expect("0.17.0", "on-quit");
    expect(tracker(button, "0.17.0").eventsAtStart()).toEqual([
      { name: "app_updated", properties: { from_version: "0.16.2", how: "restart-button" } },
    ]);
  });

  it("reports a failed install when Restart was pressed and the old version came back", () => {
    const directory = root();
    const old = tracker(directory, "0.16.2");
    old.eventsAtStart();
    old.expect("0.17.0", "restart-button");
    expect(tracker(directory, "0.16.2").eventsAtStart()).toEqual([
      { name: "update_failed", properties: { stage: "install", outcome: "failed" } },
    ]);
    expect(tracker(directory, "0.16.2").eventsAtStart()).toEqual([]);
  });

  it("does not call a waiting download a failure", () => {
    const directory = root();
    const old = tracker(directory, "0.16.2");
    old.eventsAtStart();
    old.expect("0.17.0", "on-quit");
    expect(tracker(directory, "0.16.2").eventsAtStart()).toEqual([]);
  });

  it("ignores a downgrade, a development version and a damaged file", () => {
    const directory = root();
    tracker(directory, "0.17.0").eventsAtStart();
    expect(tracker(directory, "0.16.2").eventsAtStart()).toEqual([]);
    expect(tracker(directory, "0.0.0-dev+local").eventsAtStart()).toEqual([]);
    writeFileSync(join(directory, usageLastVersionFile("desktop")), "{ not json");
    expect(tracker(directory, "0.18.0").eventsAtStart()).toEqual([]);
    expect(tracker(directory, "0.18.1").eventsAtStart()).toEqual([
      { name: "app_updated", properties: { from_version: "0.18.0", how: "other" } },
    ]);
  });

  it("treats a release as newer than its own pre-release", () => {
    const directory = root();
    tracker(directory, "0.17.0-beta.1").eventsAtStart();
    expect(tracker(directory, "0.17.0").eventsAtStart()).toEqual([
      { name: "app_updated", properties: { from_version: "0.17.0-beta.1", how: "other" } },
    ]);
  });
});

describe("usage event system fields", () => {
  it.each([
    [
      { platform: "darwin", release: "25.6.0", arch: "arm64" },
      { osVersion: "26", arch: "arm64" },
    ],
    [
      { platform: "darwin", release: "24.3.0", arch: "x64" },
      { osVersion: "15", arch: "x64" },
    ],
    [
      { platform: "darwin", release: "20.1.0", arch: "x64" },
      { osVersion: "11", arch: "x64" },
    ],
    [{ platform: "darwin", release: "19.6.0", arch: "x64" }, { arch: "x64" }],
    [
      { platform: "win32", release: "10.0.26100", arch: "x64" },
      { osVersion: "11", arch: "x64" },
    ],
    [
      { platform: "win32", release: "10.0.19045", arch: "arm64" },
      { osVersion: "10", arch: "arm64" },
    ],
    [{ platform: "linux", release: "6.8.0-45-generic", arch: "x64" }, { arch: "x64" }],
    [{ platform: "win32", release: "unknown", arch: "ia32" }, {}],
  ])("maps %j to %j", (input, expected) => {
    expect(usageEventSystem(input)).toEqual(expected);
  });
});

describe("usage day mark", () => {
  const at = (day: number, hour: number): number => new Date(2026, 11, day, hour).getTime();

  it("is due until marked, then again on the next local day, across restarts", () => {
    const directory = root();
    const first = createUsageDayMark({ directory, surface: "desktop" });
    expect(first.due(at(27, 9))).toBe(true);
    first.mark(at(27, 9));
    expect(first.due(at(27, 23))).toBe(false);
    expect(localUsageDay(at(27, 23))).toBe("2026-12-27");

    const restarted = createUsageDayMark({ directory, surface: "desktop" });
    expect(restarted.due(at(27, 23))).toBe(false);
    expect(restarted.due(at(28, 0))).toBe(true);
    expect(JSON.parse(readFileSync(join(directory, usageDayMarkFile("desktop")), "utf8"))).toEqual({
      day: "2026-12-27",
    });
  });

  it("treats an unreadable mark as due and keeps going when the folder cannot be written", () => {
    const directory = root();
    writeFileSync(join(directory, usageDayMarkFile("desktop")), '{"day":"yesterday"}');
    const mark = createUsageDayMark({ directory, surface: "desktop" });
    expect(mark.due(at(27, 9))).toBe(true);

    const missing = createUsageDayMark({
      directory: join(directory, "file", "below"),
      surface: "desktop",
    });
    writeFileSync(join(directory, "file"), "");
    missing.mark(at(27, 9));
    expect(missing.due(at(27, 10))).toBe(false);
  });
});
