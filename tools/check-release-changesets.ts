import { spawnSync } from "node:child_process";
import { readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CHANGESET_DIR = ".changeset";
const README_RE = /^readme\.md$/iu;
const MARKDOWN_RE = /\.md$/iu;

export type ChangesetCheckTarget =
  | { readonly mode: "working-tree"; readonly rootDir: string }
  | { readonly mode: "git-ref"; readonly ref: string; readonly cwd?: string };

export interface ReleaseChangesetsCheckResult {
  readonly ok: boolean;
  readonly target: ChangesetCheckTarget;
  readonly unconsumed: readonly string[];
}

type ParsedCli =
  | { readonly ok: true; readonly target: ChangesetCheckTarget }
  | { readonly ok: false; readonly error: string };

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && "code" in error;
}

function extractDirectChangesetFilename(entry: string): string | null {
  const normalized = entry.replaceAll("\\", "/").replace(/^\.\//u, "");
  if (normalized.length === 0) return null;
  if (!normalized.includes("/")) return normalized;
  const prefix = `${CHANGESET_DIR}/`;
  if (!normalized.startsWith(prefix)) return null;
  const rest = normalized.slice(prefix.length);
  if (rest.length === 0 || rest.includes("/")) return null;
  return rest;
}

export function findUnconsumedChangesets(entries: readonly string[]): string[] {
  const unconsumed = new Set<string>();
  for (const entry of entries) {
    const filename = extractDirectChangesetFilename(entry);
    if (filename === null) continue;
    if (filename.startsWith(".")) continue;
    if (!MARKDOWN_RE.test(filename)) continue;
    if (README_RE.test(filename)) continue;
    unconsumed.add(`${CHANGESET_DIR}/${filename}`);
  }
  return [...unconsumed].sort();
}

function listChangesetEntriesFromWorkingTree(rootDir: string): string[] {
  const changesetDir = join(rootDir, CHANGESET_DIR);
  let dirents;
  try {
    dirents = readdirSync(changesetDir, { withFileTypes: true });
  } catch (error) {
    if (isErrnoException(error) && error.code === "ENOENT") return [];
    throw error;
  }
  return dirents
    .filter((entry) => !entry.isDirectory())
    .map((entry) => `${CHANGESET_DIR}/${entry.name}`);
}

function listChangesetEntriesFromGitRef(ref: string, cwd: string): string[] {
  if (ref.length === 0 || ref.startsWith("-") || /[\s\0]/u.test(ref)) {
    throw new Error(`Invalid git ref: ${JSON.stringify(ref)}`);
  }
  const result = spawnSync(
    "git",
    ["ls-tree", "--full-tree", "--name-only", "-z", ref, "--", `${CHANGESET_DIR}/`],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    const detail = result.stderr.trim();
    throw new Error(
      detail.length > 0
        ? `git ls-tree failed for ref ${ref}: ${detail}`
        : `git ls-tree exited with status ${result.status ?? "unknown"} for ref ${ref}`,
    );
  }
  return result.stdout.split("\0").filter((entry) => entry.length > 0);
}

export function checkReleaseChangesets(
  target: ChangesetCheckTarget = { mode: "working-tree", rootDir: process.cwd() },
): ReleaseChangesetsCheckResult {
  const entries =
    target.mode === "working-tree"
      ? listChangesetEntriesFromWorkingTree(target.rootDir)
      : listChangesetEntriesFromGitRef(target.ref, target.cwd ?? process.cwd());
  const unconsumed = findUnconsumedChangesets(entries);
  return {
    ok: unconsumed.length === 0,
    target,
    unconsumed,
  };
}

function parseCliArgs(argv: readonly string[], cwd: string): ParsedCli {
  let ref: string | undefined;
  let rootDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--ref") {
      if (ref !== undefined) return { ok: false, error: "duplicate --ref flag" };
      const value = argv[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith("-")) {
        return { ok: false, error: "--ref requires a git ref argument" };
      }
      ref = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--ref=")) {
      if (ref !== undefined) return { ok: false, error: "duplicate --ref flag" };
      const value = arg.slice("--ref=".length);
      if (value.length === 0 || value.startsWith("-")) {
        return { ok: false, error: "--ref requires a git ref argument" };
      }
      ref = value;
      continue;
    }
    if (arg.startsWith("-")) {
      return { ok: false, error: `unknown option: ${arg}` };
    }
    if (rootDir !== undefined) {
      return { ok: false, error: `unexpected positional argument: ${arg}` };
    }
    rootDir = arg;
  }
  if (ref !== undefined && rootDir !== undefined) {
    return { ok: false, error: "cannot combine --ref with a directory path" };
  }
  if (ref !== undefined) {
    return { ok: true, target: { mode: "git-ref", ref, cwd } };
  }
  return {
    ok: true,
    target: { mode: "working-tree", rootDir: rootDir === undefined ? cwd : resolve(cwd, rootDir) },
  };
}

function formatTarget(target: ChangesetCheckTarget): string {
  return target.mode === "git-ref" ? `ref ${target.ref}` : "working tree";
}

export function main(argv: readonly string[], cwd = process.cwd()): number {
  const parsed = parseCliArgs(argv, cwd);
  if (!parsed.ok) {
    console.error(`check-release-changesets: ${parsed.error}`);
    return 1;
  }
  try {
    const result = checkReleaseChangesets(parsed.target);
    const label = formatTarget(result.target);
    if (result.ok) {
      console.log(`check-release-changesets: clean (${label}, 0 unconsumed changesets).`);
      return 0;
    }
    console.error(
      `check-release-changesets: ${result.unconsumed.length} unconsumed changeset(s) found (${label}):`,
    );
    for (const file of result.unconsumed) {
      console.error(`  ${file}`);
    }
    console.error(
      "Re-run changeset version so every .changeset/*.md file is consumed before releasing.",
    );
    return 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`check-release-changesets: ${message}`);
    return 1;
  }
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if (isErrnoException(error) && error.code === "ENOENT") return path;
    throw error;
  }
}

function isCliEntry(metaUrl: string): boolean {
  if (process.argv[1] === undefined) return false;
  return canonicalPath(resolve(process.argv[1])) === canonicalPath(fileURLToPath(metaUrl));
}

if (isCliEntry(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
