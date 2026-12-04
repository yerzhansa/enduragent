import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { z } from "zod";
import { collectFiles, ext, nonFlagArgs, runGateCli } from "./lint-fs.js";

const SCAN_ROOTS = ["packages", "apps", "tools"] as const;
const JS_EXTS: ReadonlySet<string> = new Set([".js", ".jsx", ".mjs", ".cjs"]);
const IGNORED_SEGMENTS: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  "out",
  "coverage",
  "dist-storybook",
  "playwright-report",
  "test-results",
]);
const BASELINE_REL = "tools/ts-only-baseline.json";

const BaselineSchema = z.array(z.string());

function normalizedRel(root: string, file: string): string {
  return relative(root, file).replaceAll("\\", "/");
}

function isGeneratedPath(rel: string): boolean {
  return rel.split("/").some((segment) => IGNORED_SEGMENTS.has(segment));
}

export function collectLegacyJsFiles(root: string): string[] {
  const files: string[] = [];
  for (const sub of SCAN_ROOTS) {
    const dir = join(root, sub);
    if (existsSync(dir)) collectFiles(dir, files);
  }
  return files
    .map((file) => normalizedRel(root, file))
    .filter((rel) => JS_EXTS.has(ext(rel)) && !isGeneratedPath(rel))
    .sort();
}

export function compareTsOnlyBaseline(
  current: readonly string[],
  baseline: readonly string[],
): { readonly added: readonly string[]; readonly removed: readonly string[] } {
  const baselineSet = new Set(baseline);
  const currentSet = new Set(current);
  const added = current.filter((file) => !baselineSet.has(file));
  const removed = baseline.filter((file) => !currentSet.has(file));
  return { added, removed };
}

export function main(argv: readonly string[]): number {
  const update = argv.includes("--update-baseline");
  const root = nonFlagArgs(argv)[0] ?? ".";
  const baselinePath = join(root, BASELINE_REL);
  const current = collectLegacyJsFiles(root);
  const baseline = existsSync(baselinePath)
    ? BaselineSchema.parse(JSON.parse(readFileSync(baselinePath, "utf8")))
    : [];
  const { added, removed } = compareTsOnlyBaseline(current, baseline);

  if (added.length > 0) {
    console.error(
      `check-ts-only: ${added.length} new JavaScript file(s) found (baseline may only shrink):`,
    );
    for (const file of added) {
      console.error(
        `  ${file}  [ts-only] write new source, tests, and tooling scripts in TypeScript (.ts/.tsx), not ${ext(file)}`,
      );
    }
    return 1;
  }

  if (update) {
    writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
    console.log(
      `check-ts-only: updated ${BASELINE_REL} (${baseline.length} -> ${current.length} grandfathered files).`,
    );
    return 0;
  }

  if (removed.length > 0) {
    console.log(
      `check-ts-only: ${current.length} grandfathered JS file(s) remain (${removed.length} removed; run with --update-baseline to shrink).`,
    );
    return 0;
  }

  console.log(`check-ts-only: clean (${current.length} grandfathered legacy JS files, 0 new).`);
  return 0;
}

runGateCli(import.meta.url, main);
