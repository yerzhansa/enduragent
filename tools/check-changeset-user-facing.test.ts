import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  findChangesetHits,
  findPackageNameHits,
  formatPackageNameHit,
  discoverPublishedBinaries,
  discoverUserFacingReleaseTargets,
  discoverWorkspacePackages,
  main,
  type ChangesetHit,
} from "./check-changeset-user-facing.js";
import { checkReleaseChangesets } from "./check-release-changesets.js";
import { detectTestScope } from "./ui-verification/desktop-scope.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "changeset-userfacing-lint-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function write(rel: string, contents: string): string {
  const p = join(tempDir, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, contents, "utf-8");
  return p;
}

function writeRealisticPackages(): string {
  write("pnpm-workspace.yaml", `packages:\n  - "packages/*"\n  - "apps/*"\n`);
  write(
    "packages/cycling-coach/package.json",
    JSON.stringify({ name: "cycling-coach", bin: { "cycling-coach": "dist/index.js" } }),
  );
  write("packages/core/package.json", JSON.stringify({ name: "@enduragent/core", private: true }));
  write(
    "packages/running-coach/package.json",
    JSON.stringify({
      name: "running-coach",
      bin: { "running-coach": "dist/index.js" },
      private: true,
    }),
  );
  write(
    "packages/sport-cycling/package.json",
    JSON.stringify({ name: "@enduragent/sport-cycling", private: true }),
  );
  return join(tempDir, "packages");
}

describe("User-facing content", () => {
  it.each([
    "",
    " \t\r",
    "\n\n",
    "\n# Internal notes",
    "\n---",
    "\n```text\nInternal notes\n```",
    "\n- Internal work",
    "\n<!-- Internal notes -->",
    "\n| Package | Change |",
    " ** ** ",
  ])("rejects empty or structural content %j", (text) => {
    const packages = writeRealisticPackages();
    const file = write(
      ".changeset/empty.md",
      `---\n"@enduragent/desktop": patch\n---\n\nUser-facing:${text}\n`,
    );
    expect(findChangesetHits([file], packages)).toEqual([
      expect.objectContaining({ file, line: 5, reason: "empty-user-facing" }),
    ]);
  });

  it.each([
    " Your rides now sync.",
    "\nYour rides now sync.\nYou can see them in Training.",
    "\r\n  Your rides now sync.",
    " **Your rides now sync.**",
  ])("accepts substantive content %j", (text) => {
    const packages = writeRealisticPackages();
    const file = write(
      ".changeset/valid.md",
      `---\n"@enduragent/desktop": patch\n---\n\nUser-facing:${text}\n`,
    );
    expect(findChangesetHits([file], packages)).toEqual([]);
  });

  it("checks an empty marker after a valid marker", () => {
    const packages = writeRealisticPackages();
    const file = write(
      ".changeset/multiple.md",
      `---\n"@enduragent/desktop": patch\n---\n\nUser-facing: Your rides now sync.\nUser-facing:\n`,
    );
    expect(findChangesetHits([file], packages)).toEqual([
      expect.objectContaining({ file, line: 6, reason: "empty-user-facing" }),
    ]);
  });
});

describe("discoverPublishedBinaries", () => {
  it("returns only bin+public packages, keyed by npm name", () => {
    const pkgsDir = writeRealisticPackages();
    const set = discoverPublishedBinaries(pkgsDir);
    expect([...set]).toEqual(["cycling-coach"]);
  });

  it("auto-extends when a private binary drops its private flag", () => {
    const pkgsDir = writeRealisticPackages();
    write(
      "packages/running-coach/package.json",
      JSON.stringify({ name: "running-coach", bin: { "running-coach": "dist/index.js" } }),
    );
    const set = discoverPublishedBinaries(pkgsDir);
    expect([...set].sort()).toEqual(["cycling-coach", "running-coach"]);
  });

  it("auto-removes the published binary when it is marked private", () => {
    const pkgsDir = writeRealisticPackages();
    write(
      "packages/cycling-coach/package.json",
      JSON.stringify({
        name: "cycling-coach",
        bin: { "cycling-coach": "dist/index.js" },
        private: true,
      }),
    );
    const set = discoverPublishedBinaries(pkgsDir);
    expect([...set]).toEqual([]);
  });

  it("treats a missing private field as public and an empty bin object as no bin", () => {
    const pkgsDir = writeRealisticPackages();
    write("packages/empty-bin/package.json", JSON.stringify({ name: "empty-bin", bin: {} }));
    write(
      "packages/string-bin/package.json",
      JSON.stringify({ name: "string-bin", bin: "dist/cli.js" }),
    );
    const set = discoverPublishedBinaries(pkgsDir);
    expect([...set].sort()).toEqual(["cycling-coach", "string-bin"]);
  });

  it("skips unparseable manifests without crashing", () => {
    const pkgsDir = writeRealisticPackages();
    write("packages/broken/package.json", "{ not valid json ");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const set = discoverPublishedBinaries(pkgsDir);
    expect([...set]).toEqual(["cycling-coach"]);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("returns an empty set when the packages dir does not exist", () => {
    expect([...discoverPublishedBinaries(join(tempDir, "nope"))]).toEqual([]);
  });
});

describe("discoverUserFacingReleaseTargets", () => {
  it("includes the independently released private desktop app", () => {
    const pkgsDir = writeRealisticPackages();
    expect([...discoverUserFacingReleaseTargets(pkgsDir)].sort()).toEqual([
      "@enduragent/desktop",
      "cycling-coach",
    ]);
  });
});

describe("findChangesetHits — User-facing routing", () => {
  it("PASS: a User-facing changeset that names the published binary", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/good.md",
      `---\n"cycling-coach": patch\n---\n\nUser-facing: Added /review command.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("PASS: a User-facing changeset that names only the desktop release", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/desktop.md",
      `---\n"@enduragent/desktop": patch\n---\n\nUser-facing: Desktop updates are clearer.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("FAIL: a User-facing changeset that names only the private core package", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/bad.md",
      `---\n"@enduragent/core": patch\n---\n\nUser-facing: Fixed a sync bug athletes will notice.\n`,
    );
    const hits = findChangesetHits([file], pkgsDir);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ file, namedPackages: ["@enduragent/core"] });
    expect(hits[0].line).toBeGreaterThan(0);
    expect(hits[0].column).toBeGreaterThan(0);
  });

  it("PASS (ignored): a changeset with no User-facing line, even if private-only", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/infra.md",
      `---\n"@enduragent/core": patch\n---\n\nRefactored the retry helper. Pure infra.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("PASS: names a private sport package AND the published binary", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/multi.md",
      `---\n"@enduragent/sport-cycling": patch\n"cycling-coach": patch\n---\n\nUser-facing: New zone vocabulary.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("FAIL: names only a private sport package", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/sport-only.md",
      `---\n"@enduragent/sport-cycling": minor\n---\n\nUser-facing: New zone vocabulary athletes see.\n`,
    );
    const hits = findChangesetHits([file], pkgsDir);
    expect(hits).toHaveLength(1);
    expect(hits[0].namedPackages).toEqual(["@enduragent/sport-cycling"]);
  });

  it("handles multiple User-facing lines (single hit, still flags misfiled)", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/many.md",
      `---\n"@enduragent/core": patch\n---\n\nUser-facing: First athlete-visible change.\nUser-facing: Second athlete-visible change.\n`,
    );
    const hits = findChangesetHits([file], pkgsDir);
    expect(hits).toHaveLength(1);
  });

  it("FAIL: reads only double-quoted names, so a single-quoted release target does not count", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/single-quotes.md",
      `---\n'@enduragent/desktop': patch\n---\n\nUser-facing: the desktop app shows more laps.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toMatchObject([
      { reason: "missing-release-target", namedPackages: [] },
    ]);
  });

  it("is case-insensitive on the `user-facing:` marker", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/lower.md",
      `---\n"@enduragent/core": patch\n---\n\nuser-facing: lowercase marker still counts.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toHaveLength(1);
  });

  it("does NOT treat a User-facing line in the FRONTMATTER as a body marker", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/in-frontmatter.md",
      `---\n"@enduragent/core": patch\nUser-facing: stray\n---\n\nNo body marker here.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });
});

describe("findChangesetHits — marker forms the consumer renders (escape-hole regression)", () => {
  it("FAIL: bullet `- User-facing:` filed against core only (was an escape hole)", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/bullet.md",
      `---\n"@enduragent/core": patch\n---\n\n- User-facing: athlete-visible, written as a bullet.\n`,
    );
    const hits = findChangesetHits([file], pkgsDir);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(5);
  });

  it("FAIL: indented `  User-facing:` filed against core only", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/indented.md",
      `---\n"@enduragent/core": patch\n---\n\n  User-facing: indented marker still reaches athletes.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toHaveLength(1);
  });

  it("FAIL: CRLF body with a User-facing marker filed against core only", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/crlf.md",
      `---\r\n"@enduragent/core": patch\r\n---\r\n\r\nUser-facing: CRLF line endings still detected.\r\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toHaveLength(1);
  });

  it("PASS: bullet `- User-facing:` correctly filed against the published binary", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/bullet-good.md",
      `---\n"cycling-coach": patch\n---\n\n- User-facing: bullet form, correctly filed.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("PASS (not over-flagged): `User-facing :` with a space before the colon — the consumer ignores it, so the gate must too", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/space-before-colon.md",
      `---\n"@enduragent/core": patch\n---\n\nUser-facing : has a stray space, not a real marker.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });
});

describe("findChangesetHits — non-changeset files and skip marker", () => {
  it("ignores .changeset/README.md", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/README.md",
      `# Changesets\n\nUser-facing: this is documentation, not a changeset.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("ignores config.json (not an .md, never collected as a changeset)", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(".changeset/config.json", `{ "changelog": "@changesets/cli/changelog" }`);
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("respects the skip-file marker", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/skipme.md",
      `<!-- changeset-userfacing-lint:skip-file -->\n---\n"@enduragent/core": patch\n---\n\nUser-facing: exempted by marker.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });

  it("does NOT skip when the marker appears past the 1 KB header window", () => {
    const pkgsDir = writeRealisticPackages();
    const filler = "x".repeat(1100);
    const file = write(
      ".changeset/late.md",
      `---\n"@enduragent/core": patch\n---\n\n${filler}\n<!-- changeset-userfacing-lint:skip-file -->\nUser-facing: late marker does not exempt.\n`,
    );
    expect(findChangesetHits([file], pkgsDir)).toHaveLength(1);
  });

  it("ignores files with unsupported extensions", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(".changeset/notes.txt", `User-facing: not a markdown changeset.\n`);
    expect(findChangesetHits([file], pkgsDir)).toEqual([]);
  });
});

describe("main — CLI entrypoint over the default scope", () => {
  let originalCwd: string;
  let errSpy: ReturnType<typeof vi.spyOn>;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    originalCwd = process.cwd();
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    process.chdir(originalCwd);
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("returns 1 and names the offending changeset on a misfiled User-facing line", () => {
    writeRealisticPackages();
    write(
      ".changeset/bad.md",
      `---\n"@enduragent/core": patch\n---\n\nUser-facing: athlete-visible, misfiled.\n`,
    );
    process.chdir(tempDir);
    expect(main([])).toBe(1);
    const output = errSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");
    expect(output).toContain(join(".changeset", "bad.md"));
    expect(output).toContain("See AGENTS.md.");
    expect(output).not.toMatch(/README\.md|CLAUDE\.local\.md/);
  });

  it("returns 1 and names the file, the removed package and the allowed packages", () => {
    writeRealisticPackages();
    write(".changeset/removed.md", `---\n"@enduragent/removed": patch\n---\n\nInfra only.\n`);
    process.chdir(tempDir);
    expect(main([])).toBe(1);
    const output = errSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");
    expect(output).toContain(join(".changeset", "removed.md"));
    expect(output).toContain(`"@enduragent/removed"`);
    expect(output).toContain(
      "@enduragent/core, @enduragent/sport-cycling, cycling-coach, running-coach",
    );
    expect(output).not.toContain("User-facing");
  });

  it("returns 0 when every User-facing changeset names the published binary", () => {
    writeRealisticPackages();
    write(
      ".changeset/good.md",
      `---\n"cycling-coach": patch\n---\n\nUser-facing: athlete-visible, correctly filed.\n`,
    );
    process.chdir(tempDir);
    expect(main([])).toBe(0);
  });

  it("returns 0 with an empty-scope message when there are no changesets", () => {
    writeRealisticPackages();
    write(".changeset/config.json", `{ "x": 1 }`);
    write(".changeset/README.md", `# docs`);
    process.chdir(tempDir);
    expect(main([])).toBe(0);
  });
});

describe("hit shape", () => {
  it("carries file/line/column/namedPackages on every hit", () => {
    const pkgsDir = writeRealisticPackages();
    const file = write(
      ".changeset/bad.md",
      `---\n"@enduragent/core": patch\n"@enduragent/sport-running": patch\n---\n\nUser-facing: misfiled change.\n`,
    );
    const hits: ChangesetHit[] = findChangesetHits([file], pkgsDir);
    for (const h of hits) {
      expect(h.file).toBeTruthy();
      expect(h.line).toBeGreaterThan(0);
      expect(h.column).toBeGreaterThan(0);
      expect(h.namedPackages.length).toBeGreaterThan(0);
    }
  });
});

describe("discoverWorkspacePackages", () => {
  it("reads every package matched by the workspace globs, and not the workspace root", () => {
    writeRealisticPackages();
    write("package.json", JSON.stringify({ name: "workspace-root", private: true }));
    write("apps/desktop/package.json", JSON.stringify({ name: "@enduragent/desktop" }));
    write("apps/notes/README.md", "No package here.\n");
    write("examples/demo/package.json", JSON.stringify({ name: "outside-the-globs" }));
    expect([...discoverWorkspacePackages(tempDir)].sort()).toEqual([
      "@enduragent/core",
      "@enduragent/desktop",
      "@enduragent/sport-cycling",
      "cycling-coach",
      "running-coach",
    ]);
  });

  it("reads a package file that starts with a byte order mark", () => {
    write("pnpm-workspace.yaml", `packages:\n  - "packages/*"\n`);
    write("packages/core/package.json", `\uFEFF${JSON.stringify({ name: "@enduragent/core" })}`);
    expect([...discoverWorkspacePackages(tempDir)]).toEqual(["@enduragent/core"]);
  });

  it("fails when the workspace file is missing or lists no packages", () => {
    expect(() => discoverWorkspacePackages(tempDir)).toThrow("pnpm-workspace.yaml");
    write("pnpm-workspace.yaml", "injectWorkspacePackages: true\n");
    expect(() => discoverWorkspacePackages(tempDir)).toThrow();
  });
});

describe("findPackageNameHits", () => {
  const workspacePackages = new Set(["@enduragent/coach", "enduragent-notes"]);

  function hitsFor(contents: string, name = "example.md") {
    const file = write(`.changeset/${name}`, contents);
    return findPackageNameHits([file], workspacePackages).map((hit) =>
      hit.reason === "unknown-package" ? hit.packageName : hit.reason,
    );
  }

  it.each([
    ["double quotes", `---\n"@enduragent/coach": patch\n---\n\nText.\n`],
    ["single quotes", `---\n'@enduragent/coach': patch\n---\n\nText.\n`],
    ["no quotes", `---\nenduragent-notes: patch\n---\n\nText.\n`],
    ["CRLF line ends", `---\r\n"@enduragent/coach": patch\r\n---\r\n\r\nText.\r\n`],
    ["the bump word none", `---\n"@enduragent/coach": none\n---\n\nText.\n`],
    ["an empty changeset", "---\n---\n"],
    ["an empty changeset with text", "---\n---\n\nNo release.\n"],
    ["an empty changeset with CRLF line ends", "---\r\n---\r\n"],
    ["an empty-like value as the list", "---\nfalse\n---\n"],
    ["a YAML merge key", `---\n<<: {"@enduragent/coach": patch}\n---\n`],
    ["a comment stuck to a quoted bump word", `---\n"@enduragent/coach": "minor"# why\n---\n`],
    [
      "a lone CR between two packages",
      `---\n"@enduragent/coach": patch\r"enduragent-notes": minor\n---\n`,
    ],
  ])("accepts %s", (_label, contents) => {
    expect(hitsFor(contents)).toEqual([]);
  });

  it.each([
    ["double quotes", `---\n"cycling-coach": patch\n---\n\nText.\n`],
    ["single quotes", `---\n'cycling-coach': patch\n---\n\nText.\n`],
    ["no quotes", `---\ncycling-coach: patch\n---\n\nText.\n`],
    ["CRLF line ends", `---\r\n"cycling-coach": patch\r\n---\r\n\r\nText.\r\n`],
    ["a known package first", `---\n"@enduragent/coach": patch\n"cycling-coach": patch\n---\n`],
    ["a known package last", `---\ncycling-coach: patch\n"@enduragent/coach": patch\n---\n`],
    ["a YAML merge key", `---\n<<: {"cycling-coach": patch}\n---\n`],
    [
      "the skip marker inside",
      `---\n"cycling-coach": patch\n---\n\n<!-- changeset-userfacing-lint:skip-file -->\n`,
    ],
    [
      "the skip marker above the package list",
      `<!-- changeset-userfacing-lint:skip-file -->\n---\n"cycling-coach": patch\n---\n`,
    ],
  ])("rejects a removed package written with %s", (_label, contents) => {
    expect(hitsFor(contents)).toEqual(["cycling-coach"]);
  });

  it.each([
    ["a scoped name without quotes", `---\n@enduragent/coach: patch\n---\n\nText.\n`],
    ["a list instead of a map", `---\n- "@enduragent/coach"\n---\n\nText.\n`],
    ["only a bump word", "---\npatch\n---\n\nText.\n"],
    ["an unknown bump word", `---\n"@enduragent/coach": pach\n---\n\nText.\n`],
    ["no bump word", `---\n"@enduragent/coach":\n---\n\nText.\n`],
    ["no package list", "Text.\n"],
    ["no contents", ""],
  ])("rejects a changeset with %s", (_label, contents) => {
    expect(hitsFor(contents)).toEqual(["unreadable-package-list"]);
  });

  it("names the file, the problem and the allowed packages when it cannot read a changeset", () => {
    const file = write(".changeset/typo.md", `---\n"@enduragent/coach": pach\n---\n`);
    const [hit] = findPackageNameHits([file], workspacePackages);
    const message = formatPackageNameHit(hit, workspacePackages);
    expect(message).toContain(file);
    expect(message).toContain(`"pach"`);
    expect(message).toContain("major, minor, patch, none");
    expect(message).toContain("allowed packages: @enduragent/coach, enduragent-notes");
  });

  it("ignores files that changesets does not read", () => {
    expect(hitsFor("# Changesets\n", "README.md")).toEqual([]);
    expect(hitsFor("# Changesets\n", "readme.md")).toEqual([]);
    expect(hitsFor(`---\n"cycling-coach": patch\n---\n`, "notes.txt")).toEqual([]);
    expect(hitsFor(`---\n"cycling-coach": patch\n---\n`, "notes.mdx")).toEqual([]);
  });
});

describe("the package rule on this repository", () => {
  const repositoryRoot = resolve(import.meta.dirname, "..");

  it("finds only workspace packages in every changeset", () => {
    const workspacePackages = discoverWorkspacePackages(repositoryRoot);
    const changesets = checkReleaseChangesets({
      mode: "working-tree",
      rootDir: repositoryRoot,
    }).unconsumed.map((file) => join(repositoryRoot, file));
    expect(
      findPackageNameHits(changesets, workspacePackages).map((hit) =>
        formatPackageNameHit(hit, workspacePackages),
      ),
    ).toEqual([]);
  });

  it("runs in CI for a pull request that changes only a changeset", () => {
    const git = (...args: string[]): string =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=Changeset Test",
          "-c",
          "user.email=changeset@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "core.hooksPath=/dev/null",
          ...args,
        ],
        { cwd: tempDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ).trim();
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    const base = git("rev-parse", "HEAD");
    write(".changeset/example.md", `---\n"cycling-coach": patch\n---\n`);
    git("add", ".");
    git("commit", "-q", "-m", "changeset only");
    expect(detectTestScope(tempDir, base, { pullRequestMergeRef: true })).toBe(true);
  }, 15_000);
});
