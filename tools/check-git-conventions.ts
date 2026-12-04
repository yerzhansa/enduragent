import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runGateCli } from "./lint-fs.js";

const BRANCH_PREFIXES = new Set([
  "feature",
  "bugfix",
  "chore",
  "docs",
  "refactor",
  "test",
  "performance",
  "ci",
  "style",
  "epic",
  "investigate",
  "verify",
  "release",
]);

const EXEMPT_BRANCHES = new Set(["main", "desktop", "HEAD"]);
const BOT_BRANCH_PREFIXES = ["dependabot/", "changeset-release/", "ablation/"];
const MAX_BRANCH_SLUG_LENGTH = 49;

const CONVENTIONAL_COMMIT_RE =
  /^(feat|fix|chore|docs|refactor|test|perf|ci|style|build|revert)(\([a-z0-9][a-z0-9/_-]*\))?!?: [a-z0-9]/u;

const EXEMPT_COMMIT_PREFIXES = ["Merge ", "Revert ", "Version Packages", "fixup! ", "squash! "];

export interface GitConventionViolation {
  readonly rule: "branch-name" | "commit-subject";
  readonly value: string;
  readonly detail: string;
  readonly fix: string;
}

export function validateBranchName(branch: string): GitConventionViolation | null {
  const trimmed = branch.trim();
  if (trimmed.length === 0 || EXEMPT_BRANCHES.has(trimmed)) return null;
  if (BOT_BRANCH_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) return null;

  const slashIndex = trimmed.indexOf("/");
  if (slashIndex === -1) {
    return {
      rule: "branch-name",
      value: trimmed,
      detail: `branch "${trimmed}" is missing a full-word <type>/ prefix`,
      fix: "use <type>/<kebab-slug> with a full-word prefix (e.g. feature/my-change, bugfix/my-fix, chore/my-task)",
    };
  }

  const prefix = trimmed.slice(0, slashIndex);
  const slug = trimmed.slice(slashIndex + 1);
  if (!BRANCH_PREFIXES.has(prefix)) {
    return {
      rule: "branch-name",
      value: trimmed,
      detail: `branch prefix "${prefix}" is not an allowed full-word prefix`,
      fix: `use one of: ${[...BRANCH_PREFIXES].join(", ")}`,
    };
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) {
    return {
      rule: "branch-name",
      value: trimmed,
      detail: `branch slug "${slug}" must be lowercase kebab-case`,
      fix: "use lowercase letters, digits, and single hyphens only",
    };
  }

  if (slug.length > MAX_BRANCH_SLUG_LENGTH) {
    return {
      rule: "branch-name",
      value: trimmed,
      detail: `branch slug "${slug}" is ${slug.length} characters (limit is ${MAX_BRANCH_SLUG_LENGTH})`,
      fix: "shorten the slug to fewer than 50 characters",
    };
  }

  return null;
}

export function validateCommitSubject(rawMessage: string): GitConventionViolation | null {
  const firstLine =
    rawMessage
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith("#")) ?? "";

  if (firstLine.length === 0) {
    return {
      rule: "commit-subject",
      value: firstLine,
      detail: "commit message subject is empty",
      fix: "use Conventional Commits: <type>(<scope>): <lowercase description>",
    };
  }

  if (EXEMPT_COMMIT_PREFIXES.some((prefix) => firstLine.startsWith(prefix))) {
    return null;
  }

  if (!CONVENTIONAL_COMMIT_RE.test(firstLine)) {
    return {
      rule: "commit-subject",
      value: firstLine,
      detail: `commit subject "${firstLine}" does not match Conventional Commits`,
      fix: "format as <type>(<scope>): <lowercase description> (e.g. feat(core): add retry backoff)",
    };
  }

  return null;
}

function readFlag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  return argv[index + 1];
}

function currentGitBranch(): string {
  return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function main(argv: readonly string[]): number {
  const commitMsgFile = readFlag(argv, "--commit-msg-file");
  const subjectArg = readFlag(argv, "--subject");
  const branchArg = readFlag(argv, "--branch");

  const violations: GitConventionViolation[] = [];

  if (commitMsgFile !== undefined) {
    const content = readFileSync(commitMsgFile, "utf8");
    const violation = validateCommitSubject(content);
    if (violation !== null) violations.push(violation);
  } else if (subjectArg !== undefined) {
    const violation = validateCommitSubject(subjectArg);
    if (violation !== null) violations.push(violation);
  }

  if (branchArg !== undefined) {
    const violation = validateBranchName(branchArg);
    if (violation !== null) violations.push(violation);
  } else if (commitMsgFile === undefined && subjectArg === undefined) {
    const branch = currentGitBranch();
    const violation = validateBranchName(branch);
    if (violation !== null) violations.push(violation);
  }

  if (violations.length === 0) {
    console.log("check-git-conventions: clean.");
    return 0;
  }

  console.error(`check-git-conventions: ${violations.length} violation(s) found:`);
  for (const violation of violations) {
    console.error(`  [${violation.rule}] ${violation.detail} — ${violation.fix}`);
  }
  return 1;
}

runGateCli(import.meta.url, main);
