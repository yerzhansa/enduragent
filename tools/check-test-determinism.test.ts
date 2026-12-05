import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findFakeTimerHits, findVitestConfigHits, main } from "./check-test-determinism.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "test-determinism-"));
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

describe("findFakeTimerHits", () => {
  it("flags a test file calling vi.useFakeTimers without vi.useRealTimers", () => {
    const bad = write(
      "packages/core/tests/leak.test.ts",
      'import { vi } from "vitest";\nvi.useFakeTimers();\n',
    );
    const hits = findFakeTimerHits(tempDir, [bad]);
    expect(hits.map((hit) => hit.rule)).toEqual(["unrestored-fake-timers"]);
  });

  it("accepts a test file restoring real timers directly or via an imported helper", () => {
    const direct = write(
      "packages/core/tests/direct.test.ts",
      "vi.useFakeTimers();\nvi.useRealTimers();\n",
    );
    write(
      "packages/core/tests/helpers/cleanup.ts",
      "export function reset() { vi.useRealTimers(); }\n",
    );
    const viaHelper = write(
      "packages/core/tests/helper-user.test.ts",
      'import { reset } from "./helpers/cleanup.js";\nvi.useFakeTimers();\nreset();\n',
    );
    expect(findFakeTimerHits(tempDir, [direct, viaHelper])).toEqual([]);
  });
});

describe("findVitestConfigHits", () => {
  it("flags isolate: false and missing root forks/isolate pin", () => {
    const badRoot = write(
      "vitest.config.ts",
      'export default { test: { pool: "threads", isolate: false } };\n',
    );
    const hits = findVitestConfigHits(tempDir, [badRoot]);
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.every((hit) => hit.rule === "vitest-isolation-weakened")).toBe(true);
  });

  it("accepts pinned pool: forks and isolate: true", () => {
    const goodRoot = write(
      "vitest.config.ts",
      'export default { test: { pool: "forks", isolate: true } };\n',
    );
    expect(findVitestConfigHits(tempDir, [goodRoot])).toEqual([]);
  });
});

describe("main", () => {
  it("passes on the committed repository", () => {
    expect(main([])).toBe(0);
  });
});
