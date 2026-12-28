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

const macDirectories = [
  "apps/desktop/build/",
  "apps/desktop/native/",
  "apps/desktop/resources/",
  "apps/desktop/scripts/",
  "apps/desktop/smoke/",
  "apps/desktop/src/main/",
  "apps/desktop/src/self-test/",
  "apps/desktop/src/utility/",
  "packages/core/src/secrets/",
  "packages/core/tests/secrets/",
];

export const macOnlySpecs = [
  "apps/desktop/tests/e2e/activity-review-planned-done-layout.spec.ts",
  "apps/desktop/tests/e2e/free-coach-key-not-saved.spec.ts",
  "apps/desktop/tests/e2e/repro-llm-picker-keychain-unlock-setup-save.spec.ts",
];

const macFiles = new Set([
  ...macOnlySpecs,
  ".github/workflows/ci.yml",
  "apps/desktop-renderer/src/activity-review/planned-done.ts",
  "apps/desktop-renderer/src/ui/activity-review/PlannedDone.tsx",
  "apps/desktop-renderer/src/ui/activity-review/planned-done-text.ts",
  "apps/desktop/electron-builder.yml",
  "apps/desktop/electron.telegram-acceptance.vite.config.ts",
  "apps/desktop/electron.vite.config.ts",
  "apps/desktop/package.json",
  "apps/desktop/playwright.e2e.config.ts",
  "pnpm-workspace.yaml",
  "tools/ui-verification/desktop-scope.ts",
]);

const nonMacDirectories = ["apps/desktop/build/appx/", "apps/desktop/scripts/synthetic-athlete/"];

const windowsOnlyScripts = new Set([
  "apps/desktop/scripts/generate-windows-icons.mjs",
  "apps/desktop/scripts/generate-windows-store-assets.d.mts",
  "apps/desktop/scripts/generate-windows-store-assets.mjs",
  "apps/desktop/scripts/make-test-signing-cert.ps1",
  "apps/desktop/scripts/verify-windows-packaged-self-test.d.mts",
  "apps/desktop/scripts/verify-windows-packaged-self-test.mjs",
  "apps/desktop/scripts/windows-parity-scenarios.d.mts",
  "apps/desktop/scripts/windows-parity-scenarios.mjs",
  "apps/desktop/scripts/windows-store-package-plan.d.mts",
  "apps/desktop/scripts/windows-store-package-plan.mjs",
]);

const RELEASE_BRANCH = "changeset-release/main";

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

export function requiresMac(path: string): boolean {
  if (windowsOnlyScripts.has(path)) return false;
  if (nonMacDirectories.some((directory) => path.startsWith(directory))) return false;
  return macFiles.has(path) || macDirectories.some((directory) => path.startsWith(directory));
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

function isDispatchOn(branch: string, env: NodeJS.ProcessEnv): boolean {
  return env.GITHUB_EVENT_NAME === "workflow_dispatch" && env.GITHUB_REF === `refs/heads/${branch}`;
}

function isReleaseRun(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.GITHUB_EVENT_NAME === "pull_request") return env.HEAD_REF === RELEASE_BRANCH;
  return isDispatchOn(RELEASE_BRANCH, env);
}

function isMergedRun(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.GITHUB_EVENT_NAME === "push" || isDispatchOn("main", env);
}

interface ScopeOptions {
  readonly pullRequestMergeRef?: boolean;
  readonly epicSubPullRequest?: boolean;
}

interface MacScopeOptions extends ScopeOptions {
  readonly release?: boolean;
  readonly merged?: boolean;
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

export function detectMacScope(
  repository: string,
  base: string | undefined,
  options?: MacScopeOptions,
): boolean {
  if (options?.release === true) return true;
  if (options?.merged === true || options?.epicSubPullRequest === true) return false;
  return changedPaths(repository, base, options)?.some(requiresMac) ?? true;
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

export function scopeOutput(repository: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = env.BASE_SHA;
  const options = {
    pullRequestMergeRef: isPullRequestMergeRef(env),
    epicSubPullRequest: isEpicSubPullRequest(env),
  };
  const native = detectNativeScope(repository, base, options);
  const mac = detectMacScope(repository, base, {
    ...options,
    release: isReleaseRun(env),
    merged: isMergedRun(env),
  });
  const tests = detectTestScope(repository, base, options);
  return `native=${native}\nmac=${mac}\ntests=${tests}\n`;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = scopeOutput(resolve(import.meta.dirname, "../.."));
  if (process.env.GITHUB_OUTPUT !== undefined) appendFileSync(process.env.GITHUB_OUTPUT, output);
  process.stdout.write(output);
}
