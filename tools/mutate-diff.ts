import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { runGateCli } from "./lint-fs.js";

const MUTABLE_SOURCE_RE = /^(?:packages|apps)\/[^/]+\/src\/.+\.tsx?$/u;
const EXCLUDED_SOURCE_RE =
  /(?:\.(?:test|spec|d|generated)\.tsx?$|\/index\.ts$|\/__tests__\/|\/fixtures\/)/u;

export function selectMutableFiles(changedFiles: readonly string[], repoRoot: string): string[] {
  const unique = new Set<string>();
  for (const raw of changedFiles) {
    const rel = raw.replaceAll("\\", "/").trim();
    if (!rel) continue;
    if (!MUTABLE_SOURCE_RE.test(rel)) continue;
    if (EXCLUDED_SOURCE_RE.test(rel)) continue;
    if (!existsSync(resolve(repoRoot, rel))) continue;
    unique.add(rel);
  }
  return [...unique].sort();
}

function collectChangedFiles(repoRoot: string, baseRef: string): string[] {
  const files = new Set<string>();
  const runGit = (args: readonly string[]): string => {
    try {
      return execFileSync("git", ["-C", repoRoot, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return "";
    }
  };
  for (const line of runGit(["diff", "--name-only", `${baseRef}...HEAD`]).split("\n")) {
    if (line.trim()) files.add(line.trim());
  }
  for (const line of runGit(["diff", "--name-only"]).split("\n")) {
    if (line.trim()) files.add(line.trim());
  }
  for (const line of runGit(["diff", "--cached", "--name-only"]).split("\n")) {
    if (line.trim()) files.add(line.trim());
  }
  for (const line of runGit(["ls-files", "--others", "--exclude-standard"]).split("\n")) {
    if (line.trim()) files.add(line.trim());
  }
  return [...files].sort();
}

function parseCliArgs(argv: readonly string[]): {
  readonly base: string;
  readonly files: readonly string[] | null;
  readonly dryRun: boolean;
  readonly json: boolean;
  readonly concurrency: string | null;
  readonly breakScore: string | null;
} {
  let base = "origin/main";
  let files: string[] | null = null;
  let dryRun = false;
  let json = false;
  let concurrency: string | null = null;
  let breakScore: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base" && argv[i + 1] !== undefined) {
      base = argv[++i] ?? base;
    } else if (arg === "--files" && argv[i + 1] !== undefined) {
      files = (argv[++i] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--dry-run" || arg === "--list") {
      dryRun = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--concurrency" && argv[i + 1] !== undefined) {
      concurrency = argv[++i] ?? null;
    } else if (arg === "--break" && argv[i + 1] !== undefined) {
      breakScore = argv[++i] ?? null;
    }
  }
  return { base, files, dryRun, json, concurrency, breakScore };
}

export function main(argv: readonly string[]): number {
  const opts = parseCliArgs(argv);
  const repoRoot = resolve(".");
  const rawChanged = opts.files ?? collectChangedFiles(repoRoot, opts.base);
  const mutable = selectMutableFiles(rawChanged, repoRoot);

  if (opts.json) {
    console.log(
      JSON.stringify({ base: opts.base, count: mutable.length, files: mutable }, null, 2),
    );
    if (opts.dryRun) return 0;
  } else {
    console.log(`mutate-diff: ${mutable.length} changed production file(s) scoped for StrykerJS.`);
    for (const file of mutable) console.log(`  - ${file}`);
    if (opts.dryRun) return 0;
  }

  if (mutable.length === 0) {
    console.log("mutate-diff: no changed production TypeScript files; skipping StrykerJS.");
    return 0;
  }

  const strykerBin = resolve(repoRoot, "node_modules", ".bin", "stryker");
  if (!existsSync(strykerBin)) {
    console.error("mutate-diff: stryker binary not found; run `pnpm install` first.");
    return 2;
  }

  const strykerArgs = ["run", "--mutate", mutable.join(",")];
  if (opts.concurrency !== null) {
    strykerArgs.push("--concurrency", opts.concurrency);
  }
  if (opts.breakScore !== null) {
    strykerArgs.push("--thresholds.break", opts.breakScore);
  }

  const res = spawnSync(strykerBin, strykerArgs, {
    cwd: repoRoot,
    stdio: "inherit",
    env: process.env,
  });
  return res.status ?? 1;
}

runGateCli(import.meta.url, main);
