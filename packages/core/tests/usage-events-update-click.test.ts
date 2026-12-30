import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAppUpdateTracker, usageLastVersionFile } from "../src/usage-events/app-update.js";

const INSTALL_FAILED = {
  name: "update_failed",
  properties: { stage: "install", outcome: "failed" },
};

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "usage-update-click-"));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

const file = (): string => join(directory, usageLastVersionFile("desktop"));
const stored = (): unknown => JSON.parse(readFileSync(file(), "utf8"));
const store = (value: unknown): void => writeFileSync(file(), JSON.stringify(value));

function start(appVersion: string) {
  const tracker = createAppUpdateTracker({
    directory,
    surface: "desktop",
    appVersion,
    unmarkedHow: "store",
  });
  return { tracker, events: tracker.eventsAtStart() };
}

const updated = (from: string, how: string) => ({
  name: "app_updated",
  properties: { from_version: from, how },
});

describe("a click on Restart to update without a version", () => {
  it("is kept without the field for the version", () => {
    start("0.18.0").tracker.expect(undefined, "restart-button");
    expect(stored()).toEqual({ version: "0.18.0", pending: { how: "restart-button" } });
    expect(readFileSync(file(), "utf8")).not.toContain("toVersion");
  });

  it.each(["0.18.1", "0.19.0", "1.0.0"])("made the update to %s", (version) => {
    start("0.18.0").tracker.expect(undefined, "restart-button");
    expect(start(version).events).toEqual([updated("0.18.0", "restart-button")]);
    expect(start(version).events).toEqual([]);
  });

  it("says nothing about an older version", () => {
    start("0.18.0").tracker.expect(undefined, "restart-button");
    expect(start("0.17.0").events).toEqual([]);
  });

  it("is a failed install when the old version opens again, once", () => {
    start("0.18.0").tracker.expect(undefined, "restart-button");
    expect(start("0.18.0").events).toEqual([INSTALL_FAILED]);
    expect(start("0.18.0").events).toEqual([]);
  });

  it("does not count for a late install, because the old version opened in between", () => {
    start("0.18.0").tracker.expect(undefined, "restart-button");
    start("0.18.0");
    expect(start("0.19.0").events).toEqual([updated("0.18.0", "store")]);
  });

  it("takes the place of an earlier click with a version, and the other way round", () => {
    const { tracker } = start("0.18.0");
    tracker.expect("0.19.0", "restart-button");
    tracker.expect(undefined, "restart-button");
    expect(stored()).toEqual({ version: "0.18.0", pending: { how: "restart-button" } });
    tracker.expect("0.19.0", "restart-button");
    expect(stored()).toEqual({
      version: "0.18.0",
      pending: { toVersion: "0.19.0", how: "restart-button" },
    });
  });

  it("is the only thing that can be kept without a version", () => {
    start("0.18.0").tracker.expect(undefined, "on-quit");
    expect(stored()).toEqual({ version: "0.18.0" });
  });
});

describe("a click that the app forgets", () => {
  it.each([undefined, "0.19.0"])("is no failed install, version: %s", (version) => {
    start("0.18.0").tracker.expect(version, "restart-button");
    const next = createAppUpdateTracker({ directory, surface: "desktop", appVersion: "0.18.0" });
    next.forget();
    expect(stored()).toEqual({ version: "0.18.0" });
    expect(next.eventsAtStart()).toEqual([]);
    expect(start("0.19.0").events).toEqual([updated("0.18.0", "store")]);
  });

  it("changes nothing when there was no click, and keeps the version of the last start", () => {
    const { tracker } = start("0.18.0");
    tracker.forget();
    expect(stored()).toEqual({ version: "0.18.0" });
    createAppUpdateTracker({ directory, surface: "desktop", appVersion: "0.19.0" }).forget();
    expect(start("0.19.0").events).toEqual([updated("0.18.0", "store")]);
  });

  it("writes no file when there is none", () => {
    createAppUpdateTracker({ directory, surface: "desktop", appVersion: "0.18.0" }).forget();
    expect(stored).toThrow();
  });
});

describe("a file from an older app", () => {
  it.each(["restart-button", "on-quit"])("is read as before: %s", (how) => {
    store({ version: "0.18.0", pending: { toVersion: "0.19.0", how } });
    expect(start("0.19.0").events).toEqual([updated("0.18.0", how)]);
    store({ version: "0.18.0", pending: { toVersion: "0.19.0", how } });
    expect(start("0.20.0").events).toEqual([updated("0.18.0", "store")]);
  });

  it.each([
    ["an empty version", { toVersion: "", how: "restart-button" }],
    ["null as the version", { toVersion: null, how: "restart-button" }],
    ["a damaged version", { toVersion: "next", how: "restart-button" }],
    ["no version on quit", { how: "on-quit" }],
    ["an unknown way", { how: "store" }],
  ])("has no click with %s", (_name, pending) => {
    store({ version: "0.18.0", pending });
    expect(start("0.19.0").events).toEqual([updated("0.18.0", "store")]);
    store({ version: "0.18.0", pending });
    expect(start("0.18.0").events).toEqual([]);
  });
});
