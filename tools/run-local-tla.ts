import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { collectFiles, runGateCli } from "./lint-fs.js";

const CoverageSchema = z.object({
  syncCommit: z.string().optional(),
  fingerprints: z.record(z.string(), z.string()).default({}),
});

const SOURCE_PATH_RE = /\b(?:packages|apps)\/[A-Za-z0-9_./-]+\.tsx?\b/gu;

const SHARED_RUNNER_IMPORT_RE = /from "[./]+\/run-model\.ts"/u;
const SHARED_RUNNER_PREFIXES: readonly string[] = [
  "verification/run-model.ts",
  "verification/run-model/",
];

const FALLBACK_PREFIXES: Readonly<Record<string, readonly string[]>> = {
  "verify-desktop-chat": [
    "packages/coach/src/desktop-chat/",
    "packages/coach/src/custom-workouts/",
    "packages/coach/src/coach-timeline/delete-history.ts",
    "packages/core/src/agent/chat-queue-record.ts",
    "packages/core/src/agent/chat-queue-store.ts",
    "packages/core/src/workout-change-sets/desktop.ts",
    "packages/engine/src/agent/coach-decision-tool.ts",
    "packages/engine/src/chat-queue-runner.ts",
    "apps/desktop-renderer/src/coach-chat/",
  ],
  "verify-setup-operations": [
    "apps/desktop-renderer/src/state/onboarding-slice.ts",
    "apps/desktop-renderer/src/onboarding/",
    "packages/coach/src/account-identity.ts",
    "packages/core/src/agent/codex/oauth.ts",
  ],
};

export interface ModelSuite {
  readonly name: string;
  readonly dirRel: string;
  readonly runnerRel: string;
  readonly runnerKind: "node" | "sh";
  readonly tlaCount: number;
  readonly coveredFiles: readonly string[];
  readonly coveredPrefixes: readonly string[];
  readonly runnerPrefixes: readonly string[];
}

export interface AffectedSuite {
  readonly suite: ModelSuite;
  readonly reasons: readonly string[];
}

function normalizedRel(root: string, filePath: string): string {
  return relative(root, filePath).replaceAll("\\", "/");
}

function extractRegexPaths(suiteDir: string): string[] {
  const found = new Set<string>();
  const files: string[] = [];
  collectFiles(suiteDir, files);
  for (const file of files) {
    if (!/\.(?:tla|ts|sh|md|json)$/u.test(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(SOURCE_PATH_RE)) {
      found.add(match[0]);
    }
  }
  return [...found].sort();
}

export function discoverModelSuites(repoRoot: string): ModelSuite[] {
  const modelsRoot = join(repoRoot, "verification", "models");
  if (!existsSync(modelsRoot)) return [];

  const suites: ModelSuite[] = [];
  for (const entry of readdirSync(modelsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const suiteDir = join(modelsRoot, entry.name);
    const allFiles: string[] = [];
    collectFiles(suiteDir, allFiles);
    const tlaCount = allFiles.filter((file) => file.endsWith(".tla")).length;
    if (tlaCount === 0) continue;

    const tsRunner = join(suiteDir, "scripts", "check.ts");
    const shRunner = join(suiteDir, "scripts", "check.sh");
    let runnerAbs: string | null = null;
    let runnerKind: "node" | "sh" = "node";
    if (existsSync(tsRunner)) {
      runnerAbs = tsRunner;
      runnerKind = "node";
    } else if (existsSync(shRunner)) {
      runnerAbs = shRunner;
      runnerKind = "sh";
    }
    if (runnerAbs === null) continue;

    const covered = new Set<string>();
    const coverageFile = join(suiteDir, "references", "coverage.json");
    if (existsSync(coverageFile)) {
      const parsed = CoverageSchema.parse(JSON.parse(readFileSync(coverageFile, "utf8")));
      for (const key of Object.keys(parsed.fingerprints)) {
        const relFile = key.split(" :: ")[0]?.trim();
        if (relFile) covered.add(relFile);
      }
    } else {
      for (const extracted of extractRegexPaths(suiteDir)) {
        covered.add(extracted);
      }
    }

    const dirRel = normalizedRel(repoRoot, suiteDir);
    const prefixes = [`${dirRel}/`, ...(FALLBACK_PREFIXES[entry.name] ?? [])];

    suites.push({
      name: entry.name,
      dirRel,
      runnerRel: normalizedRel(repoRoot, runnerAbs),
      runnerKind,
      tlaCount,
      coveredFiles: [...covered].sort(),
      coveredPrefixes: prefixes,
      runnerPrefixes: SHARED_RUNNER_IMPORT_RE.test(readFileSync(runnerAbs, "utf8"))
        ? SHARED_RUNNER_PREFIXES
        : [],
    });
  }

  return suites.sort((a, b) => a.name.localeCompare(b.name));
}

export function selectAffectedSuites(
  suites: readonly ModelSuite[],
  changedFiles: readonly string[],
): AffectedSuite[] {
  const normalizedChanged = [
    ...new Set(changedFiles.map((f) => f.replaceAll("\\", "/").trim()).filter(Boolean)),
  ];
  const matched: AffectedSuite[] = [];

  for (const suite of suites) {
    const coveredSet = new Set(suite.coveredFiles);
    const prefixes = [...suite.coveredPrefixes, ...suite.runnerPrefixes];
    const reasons: string[] = [];
    for (const file of normalizedChanged) {
      if (coveredSet.has(file) || prefixes.some((prefix) => file.startsWith(prefix))) {
        reasons.push(file);
      }
    }
    if (reasons.length > 0) {
      matched.push({ suite, reasons });
    }
  }
  return matched;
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
  readonly model: string | null;
  readonly all: boolean;
  readonly dryRun: boolean;
  readonly json: boolean;
} {
  let base = "origin/main";
  let files: string[] | null = null;
  let model: string | null = null;
  let all = false;
  let dryRun = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base" && argv[i + 1] !== undefined) {
      base = argv[++i] ?? base;
    } else if (arg === "--files" && argv[i + 1] !== undefined) {
      files = (argv[++i] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--model" && argv[i + 1] !== undefined) {
      model = argv[++i] ?? null;
    } else if (arg === "--all") {
      all = true;
    } else if (arg === "--dry-run" || arg === "--list") {
      dryRun = true;
    } else if (arg === "--json") {
      json = true;
    }
  }
  return { base, files, model, all, dryRun, json };
}

function runSuite(
  repoRoot: string,
  suite: ModelSuite,
): { readonly ok: boolean; readonly ms: number } {
  const start = Date.now();
  const runnerAbs = resolve(repoRoot, suite.runnerRel);
  const cmd = suite.runnerKind === "node" ? process.execPath : "sh";
  const res = spawnSync(cmd, [runnerAbs], {
    cwd: repoRoot,
    stdio: "inherit",
    env: process.env,
  });
  return { ok: res.status === 0, ms: Date.now() - start };
}

export function main(argv: readonly string[]): number {
  const opts = parseCliArgs(argv);
  const repoRoot = resolve(".");
  const suites = discoverModelSuites(repoRoot);

  let selected: AffectedSuite[];
  if (opts.model !== null) {
    const found = suites.find((s) => s.name === opts.model);
    if (found === undefined) {
      console.error(
        `run-local-tla: unknown model suite "${opts.model}". Available: ${suites.map((s) => s.name).join(", ")}`,
      );
      return 2;
    }
    selected = [{ suite: found, reasons: ["--model"] }];
  } else if (opts.all) {
    selected = suites.map((suite) => ({ suite, reasons: ["--all"] }));
  } else {
    const changed = opts.files ?? collectChangedFiles(repoRoot, opts.base);
    selected = selectAffectedSuites(suites, changed);
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          totalSuites: suites.length,
          totalTlaModels: suites.reduce((sum, s) => sum + s.tlaCount, 0),
          selected: selected.map(({ suite, reasons }) => ({
            name: suite.name,
            runner: suite.runnerRel,
            tlaCount: suite.tlaCount,
            reasons,
          })),
        },
        null,
        2,
      ),
    );
    if (opts.dryRun) return 0;
  } else {
    const totalTla = suites.reduce((sum, s) => sum + s.tlaCount, 0);
    console.log(
      `run-local-tla: discovered ${suites.length} suites (${totalTla} TLA+ models); ${selected.length} affected.`,
    );
    for (const { suite, reasons } of selected) {
      console.log(
        `  - ${suite.name} (${suite.tlaCount} models) <- ${reasons.slice(0, 3).join(", ")}`,
      );
    }
    if (opts.dryRun) return 0;
  }

  if (selected.length === 0) {
    console.log("run-local-tla: no covered subsystems changed; skipping local TLC run.");
    return 0;
  }

  let failed = 0;
  for (const { suite } of selected) {
    console.log(`\n=== Running ${suite.name} (${suite.runnerRel}) ===`);
    const result = runSuite(repoRoot, suite);
    console.log(
      `=== ${suite.name}: ${result.ok ? "PASS" : "FAIL"} (${(result.ms / 1000).toFixed(1)}s) ===`,
    );
    if (!result.ok) failed += 1;
  }

  console.log(
    `\nrun-local-tla: ${selected.length - failed}/${selected.length} affected suite(s) passed.`,
  );
  return failed === 0 ? 0 : 1;
}

runGateCli(import.meta.url, main);
