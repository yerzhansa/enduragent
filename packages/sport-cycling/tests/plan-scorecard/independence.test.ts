import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { importProblems } from "./import-scan.js";

const FOLDER = fileURLToPath(new URL("../../src/plan-scorecard", import.meta.url));

const files = readdirSync(FOLDER, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(FOLDER, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));

const DEFINES_CLAIMS = ["from-creation-draft.ts", "plan.ts"];
const MAY_READ_CLAIMS = {
  claimedPhase: ["quality/labels-match-content.ts"],
  claimedEasier: ["promises/easier-weeks-lighter.ts", "quality/labels-match-content.ts"],
  claimedPurpose: ["quality/key-sessions-say-why.ts"],
};

const read = (file: string) => readFileSync(join(FOLDER, file), "utf8");

describe("the scorecard works without the planner", () => {
  it("holds only TypeScript files, and the scan sees all of them", () => {
    expect(files.filter((file) => !file.endsWith(".ts"))).toEqual([]);
    expect(files).toContain("from-creation-draft.ts");
    expect(files).toContain("promises/hard-day-spacing.ts");
    expect(files.length).toBeGreaterThan(30);
  });

  it("runs no code from outside its folder, and only the adapter reads the planner's types", () => {
    expect(files.flatMap((file) => importProblems(file, read(file)))).toEqual([]);
  });

  it.each([
    ["a static import", 'import { rulesFor } from "../../creation-limits.js";'],
    ["an import for its side effects", 'import "../../creation-limits.js";'],
    ["a type inside a runtime import", 'import { type A } from "../../creation-limits.js";'],
    ["a re-export", 'export { rulesFor } from "../../creation-limits.js";'],
    ["a star re-export", 'export * from "../../creation-limits.js";'],
    ["a dynamic import", 'const load = () => import("../../creation-limits.js");'],
    ["a require call", 'const limits = require("../../creation-limits.js");'],
    ["an import assignment", 'import limits = require("../../creation-limits.js");'],
  ])("catches %s planted in a real check", (_name, planted) => {
    const file = "promises/hard-day-spacing.ts";
    expect(importProblems(file, `${planted}\n${read(file)}`)).toEqual([
      `${file} runs code from ../../creation-limits.js`,
    ]);
  });

  it("catches packages, hidden names, planner types and threshold values in a check", () => {
    const file = "promises/hard-day-spacing.ts";
    const problems = [
      'import { addCivilDays } from "@enduragent/kernel/planning";',
      'import { readFileSync } from "node:fs";',
      "const load = (name: string) => import(name);",
      'import type { CreationDraft } from "../../creation-draft-builder.js";',
      'type Draft = import("../../creation-draft-builder.js").CreationDraft;',
      'import { PROVISIONAL_THRESHOLDS } from "../thresholds/index.js";',
    ].map((planted) => importProblems(file, planted));
    expect(problems).toEqual([
      [`${file} runs code from @enduragent/kernel/planning`],
      [`${file} runs code from node:fs`],
      [`${file} loads a module whose name is not written out`],
      [`${file} reads types from ../../creation-draft-builder.js`],
      [`${file} reads types from ../../creation-draft-builder.js`],
      [`${file} reads threshold values instead of taking them as a parameter`],
    ]);
  });

  it.each([
    'import { PROVISIONAL_THRESHOLDS } from "../index.js";',
    'import * as scorecard from "../index.js";',
    'export { PROVISIONAL_THRESHOLDS } from "../index.js";',
    'const load = () => import("../index.js");',
    'import { PROVISIONAL_THRESHOLDS } from "..";',
  ])("catches a check that takes values from the folder's own index: %s", (planted) => {
    const file = "promises/hard-day-spacing.ts";
    expect(importProblems(file, planted)).toEqual([
      `${file} runs the whole folder through its index`,
    ]);
    expect(importProblems(file, 'import type { PlanCheck } from "../index.js";')).toEqual([]);
  });

  it.each(Object.entries(MAY_READ_CLAIMS))(
    "lets only the named checks read a plan's %s",
    (claim, mayRead) => {
      const readers = files.filter((file) => read(file).includes(claim));
      expect(readers.sort()).toEqual([...DEFINES_CLAIMS, ...mayRead].sort());
    },
  );

  it("does not let the adapter run planner code either", () => {
    const planted = 'import { rulesFor } from "../creation-limits.js";';
    expect(importProblems("from-creation-draft.ts", planted)).toHaveLength(1);
  });
});
