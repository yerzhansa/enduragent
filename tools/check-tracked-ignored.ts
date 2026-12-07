import { spawnSync } from "node:child_process";
import { nonFlagArgs, runGateCli } from "./lint-fs.js";

const GATE = "check-tracked-ignored";
const SPAWN_BUFFER = 64 * 1024 * 1024;

export interface TrackedIgnoredViolation {
  readonly file: string;
  readonly reason: "local-docs" | "gitignored";
}

function gitOutput(root: string, args: readonly string[]): string {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: SPAWN_BUFFER,
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} exited ${result.status}: ${result.stderr}`);
  }
  return result.stdout;
}

function nulFields(output: string): string[] {
  return output.split("\0").filter((field) => field !== "");
}

export function findTrackedIgnoredFiles(root: string): TrackedIgnoredViolation[] {
  const trackedDocs = new Set(nulFields(gitOutput(root, ["ls-files", "-z", "--", "docs"])));
  const trackedIgnored = new Set(
    nulFields(
      gitOutput(root, [
        "ls-files",
        "--cached",
        "--ignored",
        "--exclude-per-directory=.gitignore",
        "-z",
      ]),
    ),
  );

  const files = [...new Set([...trackedDocs, ...trackedIgnored])].sort();
  return files.map((file) => ({
    file,
    reason: trackedDocs.has(file) ? "local-docs" : "gitignored",
  }));
}

function formatViolation(violation: TrackedIgnoredViolation): string {
  const detail =
    violation.reason === "local-docs"
      ? "docs/ is local-only and must not be tracked in git"
      : "matches .gitignore and must not be force-added to git";
  return `  ${violation.file}  [${violation.reason}] ${detail}; untrack with \`git rm --cached -- ${violation.file}\``;
}

export function main(argv: readonly string[]): number {
  const root = nonFlagArgs(argv)[0] ?? ".";
  const violations = findTrackedIgnoredFiles(root);

  if (violations.length > 0) {
    console.error(`${GATE}: ${violations.length} tracked local-docs or gitignored file(s) found:`);
    for (const violation of violations) {
      console.error(formatViolation(violation));
    }
    return 1;
  }

  console.log(`${GATE}: clean (0 tracked docs/ or gitignored files).`);
  return 0;
}

runGateCli(import.meta.url, main);
