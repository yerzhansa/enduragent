import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { REPO_ROOT } from "./helpers/snapshot-harness";

const CONTRACT_PATH = join(REPO_ROOT, "tools/harness-contract.json");
const README_PATH = join(REPO_ROOT, "tools/snapshot-section-11.README.md");

const HARNESS_FILES = [
  "tools/snapshot-section-11.ts",
  "tools/snapshot-section-11-native.py",
  "tools/fuzz-parity.ts",
  "tools/measure-reference-coverage-native.py",
];

function readContractRaw(): Record<string, unknown> {
  return JSON.parse(readFileSync(CONTRACT_PATH, "utf8")) as Record<string, unknown>;
}

function stripComments(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripComments);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== "$comment")
        .map(([k, v]) => [k, stripComments(v)]),
    );
  }
  return value;
}

function readmeAllowlist(readme: string): string[] {
  const match = readme.match(/```json\n(\[[\s\S]*?\])\n```/);
  if (!match) throw new Error("README has no fenced JSON allowlist block");
  const parsed = match[1];
  if (parsed === undefined) throw new Error("README has no fenced JSON allowlist block");
  return JSON.parse(parsed) as string[];
}

describe("harness-contract.json schema shape", () => {
  it("parses and exposes exactly the expected top-level keys", () => {
    const raw = stripComments(readContractRaw()) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual([
      "conditionalKwargs",
      "fuzzOnlyOptionalPaths",
      "optionalFixturePaths",
      "powerCurveDeltaWindowDaysAgo",
    ]);
  });

  it("optionalFixturePaths and fuzzOnlyOptionalPaths are non-empty string arrays with no overlap", () => {
    const raw = stripComments(readContractRaw()) as {
      optionalFixturePaths: unknown;
      fuzzOnlyOptionalPaths: unknown;
    };
    expect(Array.isArray(raw.optionalFixturePaths)).toBe(true);
    expect(Array.isArray(raw.fuzzOnlyOptionalPaths)).toBe(true);
    const canonical = raw.optionalFixturePaths as string[];
    const fuzzOnly = raw.fuzzOnlyOptionalPaths as string[];
    expect(canonical.length).toBeGreaterThan(0);
    expect(fuzzOnly.length).toBeGreaterThan(0);
    for (const p of [...canonical, ...fuzzOnly]) {
      expect(typeof p).toBe("string");
      expect(p.startsWith("FIXTURE.")).toBe(true);
    }
    const overlap = fuzzOnly.filter((p) => canonical.includes(p));
    expect(overlap).toEqual([]);
    expect(new Set(canonical).size).toBe(canonical.length);
    expect(new Set(fuzzOnly).size).toBe(fuzzOnly.length);
  });

  it("conditionalKwargs maps every derived kwarg to a gating fixture key", () => {
    const raw = stripComments(readContractRaw()) as {
      conditionalKwargs: Record<string, string>;
      optionalFixturePaths: string[];
    };
    const map = raw.conditionalKwargs;
    expect(Object.keys(map).length).toBeGreaterThan(0);
    for (const [kwarg, sourceKey] of Object.entries(map)) {
      expect(typeof kwarg).toBe("string");
      expect(typeof sourceKey).toBe("string");
      expect(sourceKey.length).toBeGreaterThan(0);
    }
    const optionalTopLevel = new Set(
      raw.optionalFixturePaths
        .filter((p) => !p.includes("[*]") && !p.slice("FIXTURE.".length).includes("."))
        .map((p) => p.slice("FIXTURE.".length)),
    );
    for (const sourceKey of Object.values(map)) {
      expect(optionalTopLevel.has(sourceKey)).toBe(true);
    }
  });

  it("powerCurveDeltaWindowDaysAgo carries the three integer day-offsets", () => {
    const raw = stripComments(readContractRaw()) as {
      powerCurveDeltaWindowDaysAgo: Record<string, unknown>;
    };
    const w = raw.powerCurveDeltaWindowDaysAgo;
    expect(Object.keys(w).sort()).toEqual([
      "win1StartDaysAgo",
      "win2EndDaysAgo",
      "win2StartDaysAgo",
    ]);
    for (const v of Object.values(w)) {
      expect(Number.isInteger(v)).toBe(true);
    }
  });
});

describe.skipIf(!existsSync(README_PATH))("README allowlist matches the contract", () => {
  it("the fenced JSON allowlist block equals optionalFixturePaths exactly", () => {
    const raw = stripComments(readContractRaw()) as {
      optionalFixturePaths: string[];
    };
    const fromReadme = readmeAllowlist(readFileSync(README_PATH, "utf8"));
    expect(fromReadme).toEqual(raw.optionalFixturePaths);
  });
});

describe("no harness file carries a residual inline copy of the extracted literals", () => {
  const sources = HARNESS_FILES.map((rel) => ({
    rel,
    text: readFileSync(join(REPO_ROOT, rel), "utf8"),
  }));

  it("no file declares an inline _ALLOWED_OPTIONAL_PATHS set literal", () => {
    for (const { rel, text } of sources) {
      const inlineSet = /_ALLOWED_OPTIONAL_PATHS\s*=\s*\{[^}]*"FIXTURE\./.test(text);
      expect(inlineSet, `${rel} re-grew an inline allowlist set`).toBe(false);
    }
  });

  it("no file re-lists the power-curve delta-window day-offsets as inline magic numbers", () => {
    const offending = /timedelta\(days=(?:28|55)\)/;
    for (const { rel, text } of sources) {
      expect(offending.test(text), `${rel} re-listed a delta-window offset as a magic number`).toBe(
        false,
      );
    }
  });

  it("every harness file references the shared contract", () => {
    for (const { rel, text } of sources) {
      expect(text.includes("harness-contract"), `${rel} does not read the shared contract`).toBe(
        true,
      );
    }
  });
});
