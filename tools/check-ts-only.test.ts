import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareTsOnlyBaseline, main } from "./check-ts-only.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "ts-only-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function write(relativePath: string, contents: string): string {
  const path = join(tempDir, relativePath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, contents, "utf8");
  return path;
}

describe("compareTsOnlyBaseline", () => {
  it("detects newly added JS files and removed legacy files", () => {
    const result = compareTsOnlyBaseline(
      ["apps/desktop/scripts/legacy.mjs", "tools/new-script.mjs"],
      ["apps/desktop/scripts/legacy.mjs", "tools/old.cjs"],
    );
    expect(result.added).toEqual(["tools/new-script.mjs"]);
    expect(result.removed).toEqual(["tools/old.cjs"]);
  });
});

describe("main", () => {
  it("fails when an unbaselined .mjs file is added and ignores dist/", () => {
    write("tools/ts-only-baseline.json", '["apps/desktop/scripts/existing.mjs"]\n');
    write("apps/desktop/scripts/existing.mjs", "export const ok = 1;\n");
    write("packages/core/dist/bundle.js", "export const compiled = 1;\n");
    expect(main([tempDir])).toBe(0);

    write("tools/forbidden.mjs", "export const bad = 1;\n");
    expect(main([tempDir])).toBe(1);
  });

  it("passes on the committed repository", () => {
    expect(main([])).toBe(0);
  });
});
