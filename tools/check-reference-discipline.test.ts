import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findReferenceDisciplineHits, main } from "./check-reference-discipline.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "reference-discipline-"));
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

describe("findReferenceDisciplineHits", () => {
  it("flags direct ActivitySchema and WellnessDaySchema parse calls outside the rename boundary", () => {
    const badSync = write(
      "packages/core/src/reference/sync/bad.ts",
      [
        "export const a = ActivitySchema.parse(raw);",
        "export const w = WellnessDaySchema.safeParse(raw);",
      ].join("\n"),
    );
    const renameBoundary = write(
      "packages/core/src/reference/sync/rename-tp-fields.ts",
      "export const ok = WellnessDaySchema.parse(raw);\n",
    );

    const hits = findReferenceDisciplineHits(tempDir, [badSync, renameBoundary]);
    expect(hits.map((hit) => hit.rule)).toEqual(["direct-schema-parse", "direct-schema-parse"]);
    expect(hits[0]?.fix).toContain("parseRenamedActivity");
    expect(hits[1]?.fix).toContain("decodeWellnessRow");
  });

  it("flags hardcoded athlete home directories inside Reference", () => {
    const file = write(
      "packages/core/src/reference/paths-bad.ts",
      'export const dir = "~/.cycling-coach/data";\n',
    );
    const hits = findReferenceDisciplineHits(tempDir, [file]);
    expect(hits.map((hit) => hit.rule)).toEqual(["hardcoded-athlete-home"]);
  });

  it("flags raw JSON.parse(readFileSync) and writeFileSync(JSON.stringify) inside Reference", () => {
    const file = write(
      "packages/core/src/reference/io/bad.ts",
      [
        'const x = JSON.parse(readFileSync(p, "utf8"));',
        "writeFileSync(p, JSON.stringify(x));",
      ].join("\n"),
    );
    const hits = findReferenceDisciplineHits(tempDir, [file]);
    expect(hits.map((hit) => hit.rule)).toEqual(["raw-json-io", "raw-json-io"]);
  });

  it("flags string-literal in operator inside Reference metrics while allowing numeric lookup", () => {
    const file = write(
      "packages/kernel/src/reference/metrics/sample.ts",
      [
        'export const bad = "icu_intervals" in activity;',
        "export const ok = durationSecs in FACTORS;",
      ].join("\n"),
    );
    const hits = findReferenceDisciplineHits(tempDir, [file]);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.rule).toBe("metric-in-operator");
  });

  it("flags unpaired MATH_CRITICAL_RUNS and accepts paired usage", () => {
    const bad = write(
      "packages/core/tests/bad-prop.test.ts",
      "export const opts = { numRuns: MATH_CRITICAL_RUNS };\n",
    );
    const good = write(
      "packages/core/tests/good-prop.test.ts",
      "export const opts = { numRuns: MATH_CRITICAL_RUNS, timeout: MATH_CRITICAL_TIMEOUT_MS };\n",
    );
    const hits = findReferenceDisciplineHits(tempDir, [bad, good]);
    expect(hits.map((hit) => hit.rule)).toEqual(["unpaired-math-critical"]);
  });
});

describe("main", () => {
  it("passes on the committed repository", () => {
    expect(main([])).toBe(0);
  });
});
