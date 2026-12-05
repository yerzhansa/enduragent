import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findBundledMarkdown, findLineEndingProblems, main } from "./check-bundled-markdown-eol.js";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE_GIT = [
  "-c",
  "user.name=Fixture",
  "-c",
  "user.email=fixture@example.invalid",
  "-c",
  "core.autocrlf=false",
  "-c",
  "commit.gpgsign=false",
];
const LF_RULES = [
  "packages/sport-*/SOUL.md text eol=lf",
  "packages/sport-*/skills/**/*.md text eol=lf",
  "",
].join("\n");
const SPORT_FILES: Readonly<Record<string, string>> = {
  "packages/sport-demo/tsup.config.ts": 'export default { loader: { ".md": "text" } };\n',
  "packages/sport-demo/package.json":
    '{ "scripts": { "codegen": "tsx generate-sport-skills.ts" } }\n',
  "packages/sport-demo/SOUL.md": "# Soul\n\nCoach plainly.\n",
  "packages/sport-demo/skills/alpha.md": "# Alpha\n",
  "packages/sport-demo/skills/notes/draft.md": "# Draft\n",
  "packages/sport-demo/src/sport.ts":
    'import soul from "../SOUL.md";\nexport const sport = { soul };\n',
  "packages/sport-demo/tests/soul.test.ts": 'import sample from "./fixtures/sample.md";\n',
  "packages/sport-demo/tests/fixtures/sample.md": "# Sample\n",
  "packages/sport-demo/README.md": "# Demo\n",
  "packages/plain/tsup.config.ts": "export default { format: ['esm'] };\n",
  "packages/plain/src/index.ts": 'export const docs = "see README.md";\n',
};

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "bundled-markdown-eol-"));
  git("init", "-q");
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(tempDir, { recursive: true, force: true });
});

function git(...args: string[]): string {
  const result = spawnSync("git", [...FIXTURE_GIT, ...args], { cwd: tempDir, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

function write(files: Readonly<Record<string, string>>): void {
  for (const [relativePath, contents] of Object.entries(files)) {
    const path = join(tempDir, relativePath);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, contents, "utf8");
  }
}

function commit(files: Readonly<Record<string, string>>): void {
  write(files);
  git("add", "--", ...Object.keys(files));
  git("commit", "-q", "--no-verify", "-m", "fixture");
}

function runMain(): { code: number; errors: string[]; logs: string[] } {
  const errors: string[] = [];
  const logs: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
  vi.spyOn(console, "error").mockImplementation((line: unknown) => {
    errors.push(String(line));
  });
  const code = main([tempDir]);
  vi.restoreAllMocks();
  return { code, errors, logs };
}

describe("findBundledMarkdown", () => {
  it("finds imported Markdown and codegen skills, and skips tests and docs", () => {
    commit({ ...SPORT_FILES, ".gitattributes": LF_RULES });

    expect(findBundledMarkdown(tempDir)).toEqual({
      files: ["packages/sport-demo/SOUL.md", "packages/sport-demo/skills/alpha.md"],
      loaderConfigsWithoutFiles: [],
    });
  });

  it("reports a Markdown text loader whose package bundles nothing it can find", () => {
    commit({
      "packages/prompts/tsup.config.ts": "export default { loader: { '.md': 'text' } };\n",
      "packages/prompts/src/index.ts": "export const prompt = 'inline';\n",
      "packages/prompts/PROMPT.md": "# Prompt\n",
    });

    expect(findBundledMarkdown(tempDir).loaderConfigsWithoutFiles).toEqual([
      "packages/prompts/tsup.config.ts",
    ]);
    const { code, errors } = runMain();
    expect(code).toBe(1);
    expect(errors.join("\n")).toContain("packages/prompts/tsup.config.ts loads Markdown as text");
  });

  it("finds this repository's sport souls and every cycling and running skill", () => {
    const { files, loaderConfigsWithoutFiles } = findBundledMarkdown(REPO_ROOT);
    const trackedSkills = git(
      "-C",
      REPO_ROOT,
      "ls-files",
      "--",
      "packages/sport-cycling/skills/*.md",
      "packages/sport-running/skills/*.md",
    )
      .split("\n")
      .filter((file) => file !== "");

    expect(trackedSkills.length).toBeGreaterThan(0);
    expect(files).toEqual(
      expect.arrayContaining([
        "packages/sport-cycling/SOUL.md",
        "packages/sport-running/SOUL.md",
        ...trackedSkills,
      ]),
    );
    expect(loaderConfigsWithoutFiles).toEqual([]);
  });
});

describe("main", () => {
  it("passes when .gitattributes forces LF on every bundled Markdown file", () => {
    commit({ ...SPORT_FILES, ".gitattributes": LF_RULES });

    const { code, errors, logs } = runMain();
    expect(errors).toEqual([]);
    expect(code).toBe(0);
    expect(logs).toEqual([
      "check-bundled-markdown-eol: 2 bundled Markdown file(s) check out with LF.",
    ]);
  });

  it("fails for a bundled file that no LF rule covers", () => {
    commit({ ...SPORT_FILES, ".gitattributes": "packages/sport-*/SOUL.md text eol=lf\n" });

    const { code, errors } = runMain();
    expect(code).toBe(1);
    expect(errors).toContain(
      "  packages/sport-demo/skills/alpha.md checks out without forced LF (text: unspecified, eol: unspecified); add a `text eol=lf` rule that covers it to .gitattributes",
    );
    expect(errors.join("\n")).not.toContain("SOUL.md");
  });

  it("fails for a bundled file a rule turns back into CRLF", () => {
    commit({
      ...SPORT_FILES,
      ".gitattributes": `${LF_RULES}packages/sport-demo/SOUL.md eol=crlf\n`,
    });

    expect(findLineEndingProblems(tempDir, ["packages/sport-demo/SOUL.md"])).toEqual([
      {
        file: "packages/sport-demo/SOUL.md",
        reason:
          "checks out without forced LF (text: set, eol: crlf); add a `text eol=lf` rule that covers it to .gitattributes",
      },
    ]);
  });

  it("fails for a bundled file stored and checked out with CRLF from before the rule", () => {
    commit({ ...SPORT_FILES, "packages/sport-demo/skills/alpha.md": "# Alpha\r\n\r\nRest.\r\n" });
    commit({ ".gitattributes": LF_RULES });

    expect(findLineEndingProblems(tempDir, ["packages/sport-demo/skills/alpha.md"])).toEqual([
      {
        file: "packages/sport-demo/skills/alpha.md",
        reason:
          "is stored with crlf line endings; run `git add --renormalize -- packages/sport-demo/skills/alpha.md` and commit",
      },
      {
        file: "packages/sport-demo/skills/alpha.md",
        reason:
          "is checked out with crlf line endings; delete it and run `git checkout -- packages/sport-demo/skills/alpha.md`",
      },
    ]);
    expect(runMain().code).toBe(1);
  });

  it("fails when nothing in the repository bundles Markdown", () => {
    commit({ "packages/plain/src/index.ts": "export const plain = 1;\n" });

    const { code, errors } = runMain();
    expect(code).toBe(1);
    expect(errors).toContain(
      "check-bundled-markdown-eol: found no Markdown that a package build loads as text",
    );
  });

  it("fails for a bundled file that git does not track or the working tree lost", () => {
    commit({ ...SPORT_FILES, ".gitattributes": LF_RULES });
    write({ "packages/sport-demo/skills/beta.md": "# Beta\n" });
    rmSync(join(tempDir, "packages/sport-demo/SOUL.md"));

    expect(
      findLineEndingProblems(tempDir, [
        "packages/sport-demo/SOUL.md",
        "packages/sport-demo/skills/beta.md",
      ]),
    ).toEqual([
      {
        file: "packages/sport-demo/SOUL.md",
        reason:
          "is missing from the working tree; run `git checkout -- packages/sport-demo/SOUL.md`",
      },
      { file: "packages/sport-demo/skills/beta.md", reason: "is not tracked by git; add it" },
    ]);
  });
});
