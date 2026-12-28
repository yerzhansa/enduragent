import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectNativeScope,
  detectTestScope,
  isEpicSubPullRequest,
  isPullRequestMergeRef,
  requiresMac,
  requiresNative,
  scopeOutput,
} from "./desktop-scope";

const temporaryRepositories: string[] = [];

afterEach(() => {
  for (const directory of temporaryRepositories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function write(root: string, path: string, contents = "fixture\n"): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

function git(root: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=CI Scope Test",
      "-c",
      "user.email=ci-scope@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "desktop-ci-scope-"));
  temporaryRepositories.push(root);
  git(root, "init", "-q", "-b", "main");
  write(root, "README.md");
  return root;
}

function commit(root: string): string {
  git(root, "add", ".");
  git(root, "commit", "-qm", "test(ci): update fixture");
  return git(root, "rev-parse", "HEAD");
}

describe("native desktop CI scope", () => {
  it.each([
    "apps/desktop/src/main/index.ts",
    "apps/desktop/src/README.md",
    "apps/desktop/tests/e2e/application-ui-states.spec.ts",
    "apps/desktop-renderer/src/theme/application.css",
    "tools/ui-verification/desktop-scope.ts",
    "tools/intentional-deviations.yaml",
    "tools/desktop-update-contract.ts",
    "tools/generate-sport-skills.ts",
    "tools/model-catalog-bytes.ts",
    "tools/bundled-model-catalog-artifact.ts",
    "packages/coach/src/planning.ts",
    "packages/coach/tests/language-fixture.ts",
    "packages/coach-cli/src/index.ts",
    "packages/coach-client/src/index.ts",
    "packages/coach-contract/src/events.ts",
    "packages/core/src/agent.ts",
    "packages/core/tests/secrets/backends/keychain.test.ts",
    "packages/core/tests/fixtures/snapshots/manifest.json",
    "packages/engine/src/agent/coach-agent.ts",
    "packages/engine/tests/helpers/model-profiles.ts",
    "packages/i18n/src/index.ts",
    "packages/i18n/catalogs/en.json",
    "packages/kernel/src/store.ts",
    "packages/kernel-node/src/index.ts",
    "packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx",
    "packages/sport-cycling/src/index.ts",
    "packages/sport-cycling/SOUL.md",
    "packages/sport-cycling/skills/review.md",
    "packages/sync-intervals-icu/src/index.ts",
  ])("runs native checks for %s", (path) => expect(requiresNative(path)).toBe(true));

  it.each([
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.check.json",
    ".github/workflows/ci.yml",
    ".npmrc",
    ".changeset/config.json",
    "patches/example.patch",
    "packages/core/package.json",
    "packages/unrelated/package.json",
    "packages/unrelated/tsup.config.ts",
    "unknown/build-input.json",
  ])("fails closed for install, build or unknown input %s", (path) =>
    expect(requiresNative(path)).toBe(true),
  );

  it.each([
    "README.md",
    "CONTRIBUTING.md",
    "CONTEXT-MAP.md",
    "NOTICE.md",
    "LICENSE",
    "AGENTS.md",
    ".gitignore",
    ".githooks/pre-commit",
    ".github/ISSUE_TEMPLATE/bug_report.md",
    ".github/PULL_REQUEST_TEMPLATE.md",
    ".github/dependabot.yml",
    ".github/pull_request_template.md",
    ".github/workflows/merge-train.yml",
    ".github/workflows/publish-image.yml",
    ".github/workflows/version-pr.yml",
    ".changeset/example.md",
    ".agents/skills/verify-update-download/SKILL.md",
    "docs/issues/001-example.md",
    "guides/getting-started.md",
    "probes/experiment.ts",
    "specs/001-example/spec.md",
    "specs/001-example/checklists/requirements.md",
    "tools/check-code-quality.ts",
    "tools/code-quality-baseline.json",
    "tools/coach-eval/run.ts",
    "packages/core/CONTEXT.md",
    "packages/core/README.md",
    "packages/core/CHANGELOG.md",
    "packages/i18n/CONTEXT.md",
    "packages/i18n/tests/resolution.test.ts",
    "apps/desktop/CONTEXT.md",
    "apps/desktop/README.md",
    "apps/desktop/CHANGELOG.md",
    "apps/desktop-renderer/CHANGELOG.md",
    "packages/engine/tests/sync.test.ts",
    "packages/engine/tests/turn-spans.test.ts",
    "packages/core/tests/agent.test.ts",
    "packages/kernel-node/tests/migrator-e2e.test.ts",
    "packages/unrelated/CONTEXT.md",
    "apps/unrelated/CONTEXT.md",
    "packages/unrelated/src/index.ts",
    "packages/unrelated/tests/example.test.ts",
  ])("skips native checks for %s", (path) => expect(requiresNative(path)).toBe(false));

  it.each([undefined, "", "0".repeat(40), "--help", "not-a-commit"])(
    "fails closed for an invalid comparison base: %s",
    (base) => expect(detectNativeScope(fixture(), base)).toBe(true),
  );

  it("fails closed when Git cannot resolve a syntactically valid base", () => {
    const root = fixture();
    commit(root);
    expect(detectNativeScope(root, "f".repeat(40))).toBe(true);
  });

  it("skips an unchanged snapshot and documentation-only changes", () => {
    const root = fixture();
    const base = commit(root);
    expect(detectNativeScope(root, base)).toBe(false);
    write(root, "README.md", "Updated documentation\n");
    write(root, ".changeset/example.md");
    commit(root);
    expect(detectNativeScope(root, base)).toBe(false);
  });

  it("keeps unknown inputs in a mixed documentation change", () => {
    const root = fixture();
    const base = commit(root);
    write(root, "README.md", "Updated documentation\n");
    write(root, ".npmrc", "minimum-release-age=1440\n");
    commit(root);
    expect(detectNativeScope(root, base)).toBe(true);
  });

  it("detects both sides of a rename out of a native directory", () => {
    const root = fixture();
    write(root, "apps/desktop-renderer/src/view.ts");
    const base = commit(root);
    mkdirSync(join(root, "packages/unrelated/src"), { recursive: true });
    renameSync(
      join(root, "apps/desktop-renderer/src/view.ts"),
      join(root, "packages/unrelated/src/view.ts"),
    );
    commit(root);
    expect(detectNativeScope(root, base)).toBe(true);
  });

  it("detects deletion of a native input", () => {
    const root = fixture();
    write(root, "apps/desktop-renderer/src/view.ts");
    const base = commit(root);
    rmSync(join(root, "apps/desktop-renderer/src/view.ts"));
    commit(root);
    expect(detectNativeScope(root, base)).toBe(true);
  });

  it("skips unrelated package source changes without resolving workspace dependencies", () => {
    const root = fixture();
    write(
      root,
      "apps/desktop-renderer/package.json",
      JSON.stringify({
        dependencies: {
          "@enduragent/ui":
            "https://github.com/yerzhansa/enduragent-ui/releases/download/v0.1.0/enduragent-ui-0.1.0.tgz",
        },
      }),
    );
    const base = commit(root);
    write(root, "packages/unrelated/src/index.ts");
    commit(root);
    expect(detectNativeScope(root, base)).toBe(false);
  });

  it("ignores unrelated native commits that landed on main after a stale PR base", () => {
    const root = fixture();
    const base = commit(root);
    git(root, "checkout", "-qb", "pr");
    write(root, "README.md", "PR documentation change\n");
    commit(root);
    git(root, "checkout", "-q", "main");
    write(root, "apps/desktop/src/main/index.ts", "export const desktop = 1;\n");
    commit(root);
    git(root, "merge", "--no-ff", "-qm", "merge pr", "pr");
    expect(detectNativeScope(root, base, { pullRequestMergeRef: true })).toBe(false);
  });

  it("keeps comparing against base on a non-PR merge commit so earlier branch commits are not dropped", () => {
    const root = fixture();
    const base = commit(root);
    git(root, "checkout", "-qb", "pr");
    write(root, "apps/desktop/src/main/feature.ts", "export const feature = 1;\n");
    commit(root);
    git(root, "checkout", "-q", "main");
    write(root, "README.md", "main documentation change\n");
    commit(root);
    git(root, "checkout", "-q", "pr");
    git(root, "merge", "--no-ff", "-qm", "merge main into pr", "main");
    expect(detectNativeScope(root, base)).toBe(true);
    expect(detectNativeScope(root, base, { pullRequestMergeRef: false })).toBe(true);
  });

  it("runs native checks when a stale-base PR merge commit also changes a native file", () => {
    const root = fixture();
    const base = commit(root);
    git(root, "checkout", "-qb", "pr");
    write(root, "README.md", "PR documentation change\n");
    write(root, "apps/desktop/src/main/feature.ts", "export const feature = 1;\n");
    commit(root);
    git(root, "checkout", "-q", "main");
    write(root, "apps/desktop/src/main/index.ts", "export const desktop = 1;\n");
    commit(root);
    git(root, "merge", "--no-ff", "-qm", "merge pr", "pr");
    expect(detectNativeScope(root, base, { pullRequestMergeRef: true })).toBe(true);
  });

  it("fails closed on a merge commit when base is unresolvable", () => {
    const root = fixture();
    commit(root);
    git(root, "checkout", "-qb", "pr");
    write(root, "README.md", "PR documentation change\n");
    commit(root);
    git(root, "checkout", "-q", "main");
    write(root, "docs/note.md", "main doc change\n");
    commit(root);
    git(root, "merge", "--no-ff", "-qm", "merge pr", "pr");
    expect(detectNativeScope(root, "f".repeat(40), { pullRequestMergeRef: true })).toBe(true);
  });

  it("compares against base on a merge commit when base is not an ancestor of HEAD^1", () => {
    const root = fixture();
    commit(root);
    git(root, "checkout", "-qb", "unrelated-base");
    write(root, "apps/desktop/src/main/index.ts", "export const desktop = 1;\n");
    const unrelatedBase = commit(root);
    git(root, "checkout", "-q", "main");
    git(root, "checkout", "-qb", "pr");
    write(root, "README.md", "PR documentation change\n");
    commit(root);
    git(root, "checkout", "-q", "main");
    write(root, "docs/note.md", "main doc change\n");
    commit(root);
    git(root, "merge", "--no-ff", "-qm", "merge pr", "pr");
    expect(detectNativeScope(root, unrelatedBase, { pullRequestMergeRef: true })).toBe(true);
  });

  it("fails closed to base on a three-parent octopus merge commit", () => {
    const root = fixture();
    const base = commit(root);
    git(root, "checkout", "-qb", "pr-a");
    write(root, "README.md", "PR A\n");
    commit(root);
    git(root, "checkout", "-q", "main");
    git(root, "checkout", "-qb", "pr-b");
    write(root, "docs/note.md", "PR B\n");
    commit(root);
    git(root, "checkout", "-q", "main");
    write(root, "apps/desktop/src/main/index.ts", "export const desktop = 1;\n");
    commit(root);
    git(root, "merge", "--no-ff", "-qm", "octopus merge", "pr-a", "pr-b");
    expect(detectNativeScope(root, base, { pullRequestMergeRef: true })).toBe(true);
  });

  it("recognizes only GitHub pull_request merge refs", () => {
    expect(
      isPullRequestMergeRef({
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_REF: "refs/pull/42/merge",
      }),
    ).toBe(true);
    expect(
      isPullRequestMergeRef({
        GITHUB_EVENT_NAME: "push",
        GITHUB_REF: "refs/heads/main",
      }),
    ).toBe(false);
    expect(
      isPullRequestMergeRef({
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_REF: "refs/pull/42/head",
      }),
    ).toBe(false);
    expect(isPullRequestMergeRef({})).toBe(false);
  });

  it("skips workspace tests for a pull request that changes only specs", () => {
    const root = fixture();
    const base = commit(root);
    write(root, "specs/001-example/spec.md");
    write(root, "specs/001-example/checklists/requirements.md");
    commit(root);
    expect(detectTestScope(root, base, { pullRequestMergeRef: true })).toBe(false);
    expect(detectNativeScope(root, base, { pullRequestMergeRef: true })).toBe(false);
  });

  it("keeps workspace tests for a spec-only change outside a pull request", () => {
    const root = fixture();
    const base = commit(root);
    write(root, "specs/001-example/spec.md");
    commit(root);
    expect(detectTestScope(root, base)).toBe(true);
  });

  it.each(["README.md", ".gitignore", "packages/core/src/agent.ts", "tools/specs/example.ts"])(
    "keeps workspace tests when a spec pull request also changes %s",
    (path) => {
      const root = fixture();
      const base = commit(root);
      write(root, "specs/001-example/spec.md");
      write(root, path, "changed\n");
      commit(root);
      expect(detectTestScope(root, base, { pullRequestMergeRef: true })).toBe(true);
    },
  );

  it("keeps workspace tests when a file moves into specs", () => {
    const root = fixture();
    write(root, "packages/core/src/agent.ts");
    const base = commit(root);
    mkdirSync(join(root, "specs/001-example"), { recursive: true });
    renameSync(join(root, "packages/core/src/agent.ts"), join(root, "specs/001-example/agent.ts"));
    commit(root);
    expect(detectTestScope(root, base, { pullRequestMergeRef: true })).toBe(true);
  });

  it("keeps workspace tests when the change is empty or its base is unknown", () => {
    const root = fixture();
    const base = commit(root);
    expect(detectTestScope(root, base, { pullRequestMergeRef: true })).toBe(true);
    expect(detectTestScope(root, undefined, { pullRequestMergeRef: true })).toBe(true);
    expect(detectTestScope(root, "f".repeat(40), { pullRequestMergeRef: true })).toBe(true);
  });

  it("recognizes pull requests targeting epic/* branches only", () => {
    expect(
      isEpicSubPullRequest({
        GITHUB_EVENT_NAME: "pull_request",
        BASE_REF: "epic/desktop-chat-simplification",
      }),
    ).toBe(true);
    expect(
      isEpicSubPullRequest({
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_BASE_REF: "epic/release-2",
      }),
    ).toBe(true);
    expect(
      isEpicSubPullRequest({
        GITHUB_EVENT_NAME: "pull_request",
        BASE_REF: "main",
      }),
    ).toBe(false);
    expect(
      isEpicSubPullRequest({
        GITHUB_EVENT_NAME: "push",
        BASE_REF: "epic/desktop-chat-simplification",
      }),
    ).toBe(false);
    expect(isEpicSubPullRequest({})).toBe(false);
  });

  it("skips heavy native packaging on epic/* sub-PRs while keeping Linux workspace tests", () => {
    const root = fixture();
    const base = commit(root);
    write(root, "apps/desktop/src/main/index.ts", "changed\n");
    commit(root);
    expect(
      detectNativeScope(root, base, {
        pullRequestMergeRef: true,
        epicSubPullRequest: true,
      }),
    ).toBe(false);
    expect(
      detectTestScope(root, base, {
        pullRequestMergeRef: true,
        epicSubPullRequest: true,
      }),
    ).toBe(true);
    expect(
      detectNativeScope(root, base, {
        pullRequestMergeRef: true,
        epicSubPullRequest: false,
      }),
    ).toBe(true);
  });

  it("writes the native, mac and tests outputs with Node's built-in TypeScript support", () => {
    const root = fixture();
    const output = join(root, "github-output");
    const script = resolve(import.meta.dirname, "desktop-scope.ts");
    const stdout = execFileSync(process.execPath, [script], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, BASE_SHA: "", GITHUB_OUTPUT: output },
    });
    expect(stdout).toBe("native=true\nmac=true\ntests=true\n");
    expect(readFileSync(output, "utf8")).toBe(stdout);

    const epicOutput = join(root, "github-output-epic");
    const epicStdout = execFileSync(process.execPath, [script], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GITHUB_EVENT_NAME: "pull_request",
        BASE_REF: "epic/desktop-chat-simplification",
        BASE_SHA: "",
        GITHUB_OUTPUT: epicOutput,
      },
    });
    expect(epicStdout).toBe("native=false\nmac=false\ntests=true\n");
    expect(readFileSync(epicOutput, "utf8")).toBe(epicStdout);
  });
});

describe("Mac desktop CI scope", () => {
  it.each([
    "apps/desktop/src/main/index.ts",
    "apps/desktop/src/self-test/runner.ts",
    "apps/desktop/src/utility/daemon.ts",
    "apps/desktop/native/keychain-binding/keychain-binding.mm",
    "apps/desktop/resources/app-icon.png",
    "apps/desktop/smoke/security-smoke-environment.mjs",
    "apps/desktop/build/entitlements.mac.plist",
    "apps/desktop/scripts/verify-package-layout.mjs",
    "apps/desktop/scripts/support/packaged-telegram/process-safety.ts",
    "apps/desktop/scripts/windows-development-package-plan.mjs",
    "apps/desktop/scripts/a-new-script.mjs",
    "apps/desktop/electron-builder.yml",
    "apps/desktop/electron.vite.config.ts",
    "apps/desktop/electron.telegram-acceptance.vite.config.ts",
    "apps/desktop/package.json",
    "apps/desktop/playwright.e2e.config.ts",
    "apps/desktop/tests/e2e/free-coach-key-not-saved.spec.ts",
    "apps/desktop-renderer/src/activity-review/planned-done.ts",
    "apps/desktop-renderer/src/ui/activity-review/PlannedDone.tsx",
    "apps/desktop-renderer/src/ui/activity-review/planned-done-text.ts",
    "pnpm-workspace.yaml",
    "packages/core/src/secrets/index.ts",
    "packages/core/tests/secrets/backends/keychain.test.ts",
    ".github/workflows/ci.yml",
    "tools/ui-verification/desktop-scope.ts",
  ])("needs a Mac for %s", (path) => {
    expect(requiresMac(path)).toBe(true);
    expect(requiresNative(path)).toBe(true);
  });

  it.each([
    "apps/desktop-renderer/src/view.ts",
    "apps/desktop-renderer/src/ui/activity-review/RideChart.tsx",
    "apps/desktop/src/preload/index.ts",
    "apps/desktop/tests/e2e/calendar-page.spec.ts",
    "apps/desktop/tests/helpers/desktop-fixture.ts",
    "apps/desktop/build/appx/StoreLogo.png",
    "apps/desktop/scripts/synthetic-athlete/cli.ts",
    "apps/desktop/scripts/generate-windows-icons.mjs",
    "apps/desktop/scripts/make-test-signing-cert.ps1",
    "apps/desktop/scripts/verify-windows-packaged-self-test.mjs",
    "apps/desktop/scripts/windows-store-package-plan.mjs",
    "packages/core/src/agent.ts",
    "packages/core/package.json",
    "package.json",
    "pnpm-lock.yaml",
    ".github/workflows/desktop-release.yml",
    "README.md",
  ])("needs no Mac for %s", (path) => expect(requiresMac(path)).toBe(false));

  it("treats every tracked Mac path as a native path", () => {
    const repository = resolve(import.meta.dirname, "../..");
    const macPaths = execFileSync("git", ["ls-files", "-z"], {
      cwd: repository,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
      .split("\0")
      .filter(requiresMac);
    expect(macPaths.length).toBeGreaterThan(0);
    expect(macPaths.filter((path) => !requiresNative(path))).toEqual([]);
  });

  const mainPullRequest = { GITHUB_EVENT_NAME: "pull_request", BASE_REF: "main" };
  const epicPullRequest = { GITHUB_EVENT_NAME: "pull_request", BASE_REF: "epic/chat" };
  const dispatch = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/fix/a" };
  const mainDispatch = { ...dispatch, GITHUB_REF: "refs/heads/main" };
  const releaseDispatch = { ...dispatch, GITHUB_REF: "refs/heads/changeset-release/main" };
  const macPath = "apps/desktop/src/main/index.ts";
  const rendererPath = "apps/desktop-renderer/src/view.ts";
  it.each([
    [
      "the release pull request",
      { ...mainPullRequest, HEAD_REF: "changeset-release/main" },
      rendererPath,
      true,
    ],
    [
      "the release branch in an epic pull request",
      { ...epicPullRequest, HEAD_REF: "changeset-release/main" },
      rendererPath,
      true,
    ],
    ["a dispatch on the release branch", releaseDispatch, rendererPath, true],
    ["a dispatch on main that changes a Mac path", mainDispatch, macPath, false],
    ["the merge train's dispatch on main, without a base commit", mainDispatch, undefined, false],
    ["a push that changes a Mac path", { GITHUB_EVENT_NAME: "push" }, macPath, false],
    ["a push with an unreadable diff", { GITHUB_EVENT_NAME: "push" }, undefined, false],
    ["an epic pull request that changes a Mac path", epicPullRequest, macPath, false],
    [
      "a pull request that changes a Mac path",
      { ...mainPullRequest, HEAD_REF: "fix/a" },
      macPath,
      true,
    ],
    [
      "a pull request that changes no Mac path",
      { ...mainPullRequest, HEAD_REF: "fix/a" },
      rendererPath,
      false,
    ],
    [
      "a pull request with an unreadable diff",
      { ...mainPullRequest, HEAD_REF: "fix/a" },
      undefined,
      true,
    ],
    ["a dispatch that changes a Mac path", dispatch, macPath, true],
    ["a dispatch that changes no Mac path", dispatch, rendererPath, false],
    ["a dispatch with an unreadable diff", dispatch, undefined, true],
  ])("decides the Mac job for %s", (_event, env, path, expected) => {
    const root = fixture();
    const base = commit(root);
    if (path !== undefined) write(root, path);
    write(root, "docs/note.md");
    commit(root);
    const output = scopeOutput(root, { ...env, BASE_SHA: path === undefined ? "" : base });
    expect(output).toContain(`\nmac=${expected}\n`);
  });
});
