import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const nativeDirectories = [
  "apps/desktop/",
  "apps/desktop-renderer/",
  "packages/coach/",
  "packages/coach-cli/",
  "packages/coach-client/",
  "packages/coach-contract/",
  "packages/core/",
  "packages/engine/",
  "packages/i18n/",
  "packages/kernel/",
  "packages/kernel-node/",
  "packages/sport-cycling/",
  "packages/sync-intervals-icu/",
];

const nativeToolPaths = new Set([
  "tools/bundled-model-catalog-artifact.ts",
  "tools/desktop-update-contract.ts",
  "tools/generate-sport-skills.ts",
  "tools/intentional-deviations.yaml",
  "tools/model-catalog-bytes.ts",
]);

const nativePackageTestDirectories = [
  "packages/core/tests/fixtures/",
  "packages/core/tests/secrets/",
  "packages/engine/tests/helpers/",
  "packages/kernel-node/tests/fixtures/",
];

const nativePackageTestFiles = new Set(["packages/coach/tests/language-fixture.ts"]);

const nonNativeRootFiles = new Set([
  ".gitignore",
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/dependabot.yml",
  ".github/pull_request_template.md",
  ".github/workflows/merge-train.yml",
  ".github/workflows/publish-image.yml",
  ".github/workflows/version-pr.yml",
  "AGENTS.md",
  "CONTEXT-MAP.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "NOTICE.md",
  "README.md",
]);

const nonNativeDirectories = [
  ".agents/",
  ".githooks/",
  ".github/ISSUE_TEMPLATE/",
  "docs/",
  "guides/",
  "probes/",
  "specs/",
  "verification/",
];

export function requiresNative(path: string): boolean {
  if (nonNativeRootFiles.has(path)) return false;
  if (nonNativeDirectories.some((directory) => path.startsWith(directory))) return false;
  if (/^\.changeset\/[^/]+\.md$/u.test(path)) return false;
  if (/^(?:apps|packages)\/[^/]+\/(?:CONTEXT|README|CHANGELOG)\.md$/u.test(path)) return false;
  if (/^packages\/[^/]+\/tests\//u.test(path)) {
    return (
      nativePackageTestFiles.has(path) ||
      nativePackageTestDirectories.some((directory) => path.startsWith(directory))
    );
  }
  if (path.startsWith("tools/")) {
    return path.startsWith("tools/ui-verification/") || nativeToolPaths.has(path);
  }
  if (nativeDirectories.some((directory) => path.startsWith(directory))) return true;
  if (/^packages\/[^/]+\/src\//u.test(path)) return false;
  return true;
}

function isTwoParentMerge(repository: string): boolean {
  const line = execFileSync("git", ["rev-list", "--parents", "-n", "1", "HEAD"], {
    cwd: repository,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  return line.split(/\s+/u).length === 3;
}

function isAncestor(repository: string, ancestor: string, descendant: string): boolean {
  return (
    spawnSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], {
      cwd: repository,
      stdio: "ignore",
    }).status === 0
  );
}

export function isPullRequestMergeRef(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.GITHUB_EVENT_NAME === "pull_request" &&
    /^refs\/pull\/\d+\/merge$/u.test(env.GITHUB_REF ?? "")
  );
}

export function isEpicSubPullRequest(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.GITHUB_EVENT_NAME !== "pull_request") return false;
  const baseRef = env.BASE_REF ?? env.GITHUB_BASE_REF ?? "";
  return baseRef.startsWith("epic/");
}

interface ScopeOptions {
  readonly pullRequestMergeRef?: boolean;
  readonly epicSubPullRequest?: boolean;
}

function changedPaths(
  repository: string,
  base: string | undefined,
  options?: ScopeOptions,
): readonly string[] | undefined {
  if (base === undefined || !/^[a-f\d]{40}$/u.test(base) || /^0+$/u.test(base)) return undefined;
  try {
    const comparisonBase =
      options?.pullRequestMergeRef === true &&
      isTwoParentMerge(repository) &&
      isAncestor(repository, base, "HEAD^1")
        ? "HEAD^1"
        : base;
    return execFileSync(
      "git",
      ["diff", "--name-only", "--no-renames", "-z", comparisonBase, "HEAD", "--"],
      {
        cwd: repository,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    )
      .split("\0")
      .filter(Boolean);
  } catch {
    return undefined;
  }
}

export function detectNativeScope(
  repository: string,
  base: string | undefined,
  options?: ScopeOptions,
): boolean {
  if (options?.epicSubPullRequest === true) return false;
  return changedPaths(repository, base, options)?.some(requiresNative) ?? true;
}

export function detectTestScope(
  repository: string,
  base: string | undefined,
  options?: ScopeOptions,
): boolean {
  if (options?.pullRequestMergeRef !== true) return true;
  const paths = changedPaths(repository, base, options);
  if (paths === undefined || paths.length === 0) return true;
  return !paths.every((path) => path.startsWith("specs/"));
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repository = resolve(import.meta.dirname, "../..");
  const base = process.env.BASE_SHA;
  const options = {
    pullRequestMergeRef: isPullRequestMergeRef(process.env),
    epicSubPullRequest: isEpicSubPullRequest(process.env),
  };
  const native = detectNativeScope(repository, base, options);
  const tests = detectTestScope(repository, base, options);
  const output = `native=${native}\ntests=${tests}\n`;
  if (process.env.GITHUB_OUTPUT !== undefined) appendFileSync(process.env.GITHUB_OUTPUT, output);
  process.stdout.write(output);
}
