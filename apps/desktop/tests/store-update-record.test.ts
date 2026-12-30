import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createStoreUpdateRecord,
  STORE_UPDATE_RECORD_FILE_NAME,
} from "../src/main/store-update-record.js";

let directory: string;
let root: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "store-update-record-"));
  root = join(directory, "preferences");
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function open(version = "0.18.0", log: (message: string) => void = vi.fn()) {
  return createStoreUpdateRecord({ root, version, log });
}

const path = (): string => join(root, STORE_UPDATE_RECORD_FILE_NAME);

describe("the Store update record", () => {
  it("starts empty and writes nothing until there is something to keep", () => {
    const record = open();
    expect(record.read()).toEqual({ downloaded: false });
    expect(record.write({ downloaded: false })).toBe(true);
    expect(existsSync(path())).toBe(false);
  });

  it("keeps a finished download and the last install for the next start", () => {
    expect(open().write({ downloaded: true, install: "started" })).toBe(true);
    expect(JSON.parse(readFileSync(path(), "utf8"))).toEqual({
      version: "0.18.0",
      downloaded: true,
      install: "started",
    });
    expect(open().read()).toEqual({ downloaded: true, install: "started" });
  });

  it.each(["started", "failed", "declined", "limit"] as const)(
    "keeps the install %s",
    (install) => {
      open().write({ downloaded: false, install });
      expect(open().read()).toEqual({ downloaded: false, install });
    },
  );

  it("deletes the file when nothing is left to keep", () => {
    const record = open();
    record.write({ downloaded: true });
    record.write({ downloaded: false });
    expect(existsSync(path())).toBe(false);
    expect(record.read()).toEqual({ downloaded: false });
  });

  it("deletes both values when another version runs", () => {
    open("0.18.0").write({ downloaded: true, install: "started" });
    expect(open("0.19.0").read()).toEqual({ downloaded: false });
    expect(existsSync(path())).toBe(false);
    expect(open("0.18.0").read()).toEqual({ downloaded: false });
  });

  it.each([
    ["no JSON", "{"],
    ["a list", "[]"],
    ["no version", '{"downloaded":true}'],
    ["a wrong download value", '{"version":"0.18.0","downloaded":"yes"}'],
    ["an unknown install", '{"version":"0.18.0","downloaded":true,"install":"maybe"}'],
    ["too much text", `{"version":"0.18.0","downloaded":true,"more":"${"x".repeat(2_000)}"}`],
  ])("starts empty after a file with %s", (_label, contents) => {
    open().write({ downloaded: true });
    writeFileSync(path(), contents);
    expect(open().read()).toEqual({ downloaded: false });
    expect(existsSync(path())).toBe(false);
  });

  it("says when a write did not reach the disk, and does not throw", () => {
    writeFileSync(root, "a file in the place of the folder");
    const log = vi.fn();
    const record = open("0.18.0", log);
    expect(record.read()).toEqual({ downloaded: false });
    expect(record.write({ downloaded: true, install: "started" })).toBe(false);
    expect(log).toHaveBeenCalledWith("desktop-store-update-record-failed write");
  });
});
