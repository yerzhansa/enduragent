import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findTrackedIgnoredFiles, main } from "./check-tracked-ignored.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

let tempDir: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

function write(relativePath: string, contents: string): void {
  const path = join(tempDir, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, "utf8");
}

function commit(files: Readonly<Record<string, string>>, force = false): void {
  const paths = Object.keys(files);
  for (const [relativePath, contents] of Object.entries(files)) {
    write(relativePath, contents);
  }
  const addArgs = force ? ["add", "-f", "--", ...paths] : ["add", "--", ...paths];
  git(tempDir, ...addArgs);
  git(tempDir, "commit", "-qm", "chore(test): fixture");
}

function runMain(argv: readonly string[] = [tempDir]): {
  readonly code: number;
  readonly logs: string[];
  readonly errors: string[];
} {
  const logs: string[] = [];
  const errors: string[] = [];
  const logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  });
  const errorSpy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  });
  try {
    return { code: main(argv), logs, errors };
  } finally {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  }
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "check-tracked-ignored-"));
  git(tempDir, "init", "-q", "-b", "main");
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("findTrackedIgnoredFiles", () => {
  it("passes when tracked files are not ignored and docs/ stays untracked", () => {
    commit({
      ".gitignore": "docs/\n.env\npreviews/*\n!previews/baseline.json\n",
      "README.md": "# Repo\n",
      "previews/baseline.json": "{}\n",
    });
    write("docs/adr/0093-local.md", "# Local ADR\n");
    write(".env", "SECRET=1\n");

    expect(findTrackedIgnoredFiles(tempDir)).toEqual([]);
    const result = runMain();
    expect(result.code).toBe(0);
    expect(result.errors).toEqual([]);
    expect(result.logs).toEqual([
      "check-tracked-ignored: clean (0 tracked docs/ or gitignored files).",
    ]);
  });

  it("fails when a file under docs/ is force-added", () => {
    commit({ ".gitignore": "docs/\n", "README.md": "# Repo\n" });
    commit({ "docs/adr/0093-example.md": "# ADR\n" }, true);

    expect(findTrackedIgnoredFiles(tempDir)).toEqual([
      { file: "docs/adr/0093-example.md", reason: "local-docs" },
    ]);
    const result = runMain();
    expect(result.code).toBe(1);
    expect(result.errors.join("\n")).toContain("docs/adr/0093-example.md");
    expect(result.errors.join("\n")).toContain("[local-docs]");
  });

  it("still blocks docs/ even when docs/ is missing from .gitignore", () => {
    commit({ "README.md": "# Repo\n", "docs/notes with spaces.md": "# Note\n" });

    expect(findTrackedIgnoredFiles(tempDir)).toEqual([
      { file: "docs/notes with spaces.md", reason: "local-docs" },
    ]);
    expect(runMain().code).toBe(1);
  });

  it("fails when any other gitignored file is force-added, including nested .gitignore", () => {
    commit({
      ".gitignore": ".env\n",
      "packages/demo/.gitignore": "*.secret\n",
    });
    commit({ ".env": "KEY=1\n", "packages/demo/token.secret": "abc\n" }, true);

    expect(findTrackedIgnoredFiles(tempDir)).toEqual([
      { file: ".env", reason: "gitignored" },
      { file: "packages/demo/token.secret", reason: "gitignored" },
    ]);
    const result = runMain();
    expect(result.code).toBe(1);
    expect(result.errors.join("\n")).toContain("[gitignored]");
  });

  it("ignores local .git/info/exclude and core.excludesFile so results stay identical to CI", () => {
    commit({ ".gitignore": "docs/\n", "README.md": "# Repo\n" });
    write(".git/info/exclude", "README.md\n");
    const globalExclude = join(tempDir, ".git", "global-ignore");
    writeFileSync(globalExclude, "README.md\n", "utf8");
    git(tempDir, "config", "core.excludesFile", globalExclude);

    expect(findTrackedIgnoredFiles(tempDir)).toEqual([]);
  });

  it("passes on this repository", () => {
    expect(findTrackedIgnoredFiles(REPO_ROOT)).toEqual([]);
  });
});
