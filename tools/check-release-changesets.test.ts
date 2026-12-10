import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { z } from "zod";
import {
  checkReleaseChangesets,
  findUnconsumedChangesets,
  main,
} from "./check-release-changesets.js";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const scriptPath = resolve(repositoryRoot, "tools/check-release-changesets.ts");
const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix = "release-changesets-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeRel(root: string, relPath: string, contents = "fixture\n"): void {
  const fullPath = join(root, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, contents, "utf8");
}

function git(root: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Release Changeset Test",
      "-c",
      "user.email=release-changesets@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function commitAll(root: string, message: string): string {
  git(root, "add", "-A");
  git(root, "commit", "-qm", message);
  return git(root, "rev-parse", "HEAD");
}

function initGitRepo(): string {
  const root = makeTempDir("release-changesets-git-");
  git(root, "init", "-q", "-b", "main");
  return root;
}

const workflowStepSchema = z.object({
  name: z.string().optional(),
  if: z.union([z.string(), z.boolean()]).optional(),
  run: z.string().optional(),
});

const workflowJobSchema = z.object({
  needs: z.union([z.string(), z.array(z.string())]).default([]),
  steps: z.array(workflowStepSchema),
});

const workflowSchema = z.object({
  jobs: z.record(z.string(), workflowJobSchema),
});

function loadWorkflow(name: string) {
  return workflowSchema.parse(
    parse(readFileSync(join(repositoryRoot, ".github/workflows", name), "utf8")),
  );
}

describe("findUnconsumedChangesets", () => {
  it("ignores config, README variants, dotfiles, non-markdown, and nested paths", () => {
    expect(
      findUnconsumedChangesets([
        ".changeset/config.json",
        ".changeset/pre.json",
        ".changeset/README.md",
        ".changeset/readme.md",
        ".changeset/Readme.MD",
        ".changeset/.hidden.md",
        ".changeset/notes.txt",
        ".changeset/nested/ignored.md",
        "docs/other.md",
        "",
      ]),
    ).toEqual([]);
  });

  it("flags unconsumed changesets matching the 71598b698 release fixture in sorted order", () => {
    expect(
      findUnconsumedChangesets([
        ".changeset/config.json",
        ".changeset/README.md",
        ".changeset/open-on-coach-no-setup-gate.md",
        ".changeset/flexible-plan-change-totals.md",
      ]),
    ).toEqual([
      ".changeset/flexible-plan-change-totals.md",
      ".changeset/open-on-coach-no-setup-gate.md",
    ]);
  });

  it("normalizes bare filenames, backslashes, and duplicates", () => {
    expect(
      findUnconsumedChangesets([
        "open-on-coach-no-setup-gate.md",
        ".changeset\\open-on-coach-no-setup-gate.md",
        "./.changeset/flexible-plan-change-totals.md",
        "README.md",
      ]),
    ).toEqual([
      ".changeset/flexible-plan-change-totals.md",
      ".changeset/open-on-coach-no-setup-gate.md",
    ]);
  });
});

describe("checkReleaseChangesets (working tree)", () => {
  it("passes when .changeset directory does not exist", () => {
    const root = makeTempDir();
    const result = checkReleaseChangesets({ mode: "working-tree", rootDir: root });
    expect(result.ok).toBe(true);
    expect(result.unconsumed).toEqual([]);
  });

  it("passes when .changeset contains only config, README, and a subdirectory ending in .md", () => {
    const root = makeTempDir();
    writeRel(root, ".changeset/config.json", "{}\n");
    writeRel(root, ".changeset/README.md", "# Changesets\n");
    mkdirSync(join(root, ".changeset/not-a-file.md"), { recursive: true });
    const result = checkReleaseChangesets({ mode: "working-tree", rootDir: root });
    expect(result.ok).toBe(true);
    expect(result.unconsumed).toEqual([]);
  });

  it("fails and lists every unconsumed changeset file", () => {
    const root = makeTempDir();
    writeRel(root, ".changeset/config.json", "{}\n");
    writeRel(root, ".changeset/README.md", "# Changesets\n");
    writeRel(
      root,
      ".changeset/open-on-coach-no-setup-gate.md",
      '---\n"@enduragent/desktop": patch\n---\n\nUnconsumed 1.\n',
    );
    writeRel(
      root,
      ".changeset/flexible-plan-change-totals.md",
      '---\n"@enduragent/desktop": patch\n---\n\nUnconsumed 2.\n',
    );
    const result = checkReleaseChangesets({ mode: "working-tree", rootDir: root });
    expect(result.ok).toBe(false);
    expect(result.unconsumed).toEqual([
      ".changeset/flexible-plan-change-totals.md",
      ".changeset/open-on-coach-no-setup-gate.md",
    ]);
  });
});

describe("checkReleaseChangesets (--ref)", () => {
  it("checks historical commits independently of the current working tree", () => {
    const root = initGitRepo();
    writeRel(root, "README.md", "# Repo\n");
    const withoutChangesetDir = commitAll(root, "chore: init without changeset dir");

    writeRel(root, ".changeset/config.json", "{}\n");
    writeRel(root, ".changeset/README.md", "# Changesets\n");
    writeRel(
      root,
      ".changeset/open-on-coach-no-setup-gate.md",
      '---\n"@enduragent/desktop": patch\n---\n\nUnconsumed 1.\n',
    );
    writeRel(
      root,
      ".changeset/flexible-plan-change-totals.md",
      '---\n"@enduragent/desktop": patch\n---\n\nUnconsumed 2.\n',
    );
    const dirtyReleaseCommit = commitAll(root, "Version Packages");

    rmSync(join(root, ".changeset/open-on-coach-no-setup-gate.md"));
    rmSync(join(root, ".changeset/flexible-plan-change-totals.md"));
    const cleanReleaseCommit = commitAll(root, "Version Packages");

    expect(
      checkReleaseChangesets({ mode: "git-ref", ref: withoutChangesetDir, cwd: root }),
    ).toMatchObject({ ok: true, unconsumed: [] });

    expect(
      checkReleaseChangesets({ mode: "git-ref", ref: dirtyReleaseCommit, cwd: root }),
    ).toMatchObject({
      ok: false,
      unconsumed: [
        ".changeset/flexible-plan-change-totals.md",
        ".changeset/open-on-coach-no-setup-gate.md",
      ],
    });

    expect(
      checkReleaseChangesets({ mode: "git-ref", ref: cleanReleaseCommit, cwd: root }),
    ).toMatchObject({ ok: true, unconsumed: [] });
  });

  it("throws on nonexistent or flag-like git refs", () => {
    const root = initGitRepo();
    writeRel(root, "README.md", "# Repo\n");
    commitAll(root, "chore: init");

    expect(() =>
      checkReleaseChangesets({ mode: "git-ref", ref: "does-not-exist", cwd: root }),
    ).toThrow(/git ls-tree failed/u);
    expect(() =>
      checkReleaseChangesets({ mode: "git-ref", ref: "--help", cwd: root }),
    ).toThrow(/Invalid git ref/u);
  });
});

describe("main and Node native CLI execution", () => {
  it("reports clean status with exit 0 and unconsumed files with exit 1", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const root = initGitRepo();
    writeRel(root, ".changeset/config.json", "{}\n");
    writeRel(root, ".changeset/README.md", "# Changesets\n");
    const cleanCommit = commitAll(root, "Version Packages");

    expect(main([], root)).toBe(0);
    expect(logSpy.mock.calls.flat().join("\n")).toContain("0 unconsumed changesets");

    writeRel(root, ".changeset/open-on-coach-no-setup-gate.md", "---\n---\n\nUnconsumed.\n");
    const dirtyCommit = commitAll(root, "Version Packages");

    expect(main([], root)).toBe(1);
    expect(errSpy.mock.calls.flat().join("\n")).toContain(
      ".changeset/open-on-coach-no-setup-gate.md",
    );

    errSpy.mockClear();
    expect(main(["--ref", dirtyCommit], root)).toBe(1);
    expect(errSpy.mock.calls.flat().join("\n")).toContain(
      ".changeset/open-on-coach-no-setup-gate.md",
    );

    expect(main([`--ref=${cleanCommit}`], root)).toBe(0);
  });

  it.each([
    [["--ref"]],
    [["--ref", "--other"]],
    [["--ref="]],
    [["--ref", "HEAD", "--ref", "HEAD"]],
    [["--unknown"]],
    [["--ref", "HEAD", "."]],
    [["dir-a", "dir-b"]],
  ])("exits 1 on invalid CLI args %j", (args) => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const root = makeTempDir();
    expect(main(args, root)).toBe(1);
    expect(errSpy).toHaveBeenCalled();
  });

  it("executes directly with Node native TypeScript support including via symlink", () => {
    const root = makeTempDir("release-changesets-node-");
    mkdirSync(join(root, "tools"), { recursive: true });
    symlinkSync(scriptPath, join(root, "tools/check-release-changesets.ts"));
    writeRel(root, ".changeset/config.json", "{}\n");
    writeRel(root, ".changeset/README.md", "# Changesets\n");

    const clean = spawnSync(process.execPath, ["tools/check-release-changesets.ts"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stdout).toContain("0 unconsumed changesets");

    writeRel(root, ".changeset/open-on-coach-no-setup-gate.md", "---\n---\n\nUnconsumed.\n");
    const dirty = spawnSync(process.execPath, ["tools/check-release-changesets.ts"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(dirty.status).toBe(1);
    expect(dirty.stderr).toContain(".changeset/open-on-coach-no-setup-gate.md");
  });
});

describe("release changeset workflow enforcement", () => {
  it("gates changeset-release/main PRs inside the required ci.yml check job", () => {
    const ci = loadWorkflow("ci.yml");
    const check = ci.jobs.check;
    const testGate = ci.jobs.test;
    expect(check).toBeDefined();
    expect(testGate).toBeDefined();
    const gateStep = check?.steps.find((step) =>
      step.run?.includes("node tools/check-release-changesets.ts"),
    );
    expect(gateStep?.if).toBe(
      "github.event_name == 'pull_request' && github.head_ref == 'changeset-release/main'",
    );
    const testNeeds = Array.isArray(testGate?.needs) ? testGate.needs : [testGate?.needs];
    expect(testNeeds).toContain("check");
  });

  it("runs the changeset gate before tag creation or workflow dispatch in both coordinators", () => {
    const versionPr = loadWorkflow("version-pr.yml");
    for (const jobName of ["package-coordinator", "desktop-coordinator"] as const) {
      const coordinatorJob = versionPr.jobs[jobName];
      expect(coordinatorJob, jobName).toBeDefined();
      const combinedScript = (coordinatorJob?.steps ?? [])
        .flatMap((step) => step.run ?? [])
        .join("\n");
      const gateIndex = combinedScript.indexOf("node tools/check-release-changesets.ts");
      const tagCreateIndex = combinedScript.indexOf("/git/refs");
      const dispatchIndex = combinedScript.indexOf("gh workflow run");
      expect(gateIndex, jobName).toBeGreaterThanOrEqual(0);
      expect(tagCreateIndex, jobName).toBeGreaterThan(gateIndex);
      expect(dispatchIndex, jobName).toBeGreaterThan(gateIndex);
    }
  });
});
