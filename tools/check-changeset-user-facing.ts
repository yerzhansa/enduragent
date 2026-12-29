import { globSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { ext, collectFiles, makeSkipCheck, nonFlagArgs, runGateCli } from "./lint-fs.js";

export interface ChangesetHit {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly namedPackages: readonly string[];
  readonly reason: "missing-release-target" | "empty-user-facing";
}

export type PackageNameHit =
  | { readonly file: string; readonly reason: "unknown-package"; readonly packageName: string }
  | { readonly file: string; readonly reason: "unreadable-package-list"; readonly detail: string };

const MD_EXTS = new Set([".md", ".mdx"]);

const NON_CHANGESET_BASENAMES: ReadonlySet<string> = new Set(["README.md", "config.json"]);

const SKIP_DIRECTIVE = "changeset-userfacing-lint:skip-file";
const INDEPENDENT_RELEASE_TARGETS: ReadonlySet<string> = new Set(["@enduragent/desktop"]);

const isSkippedFile = makeSkipCheck(SKIP_DIRECTIVE);

const USER_FACING_RE = /user-facing:/i;

const FRONTMATTER_PKG_RE = /^[ \t]*"([^"]+)"[ \t]*:[ \t]*\S/;

const CHANGESETS_README_RE = /^readme\.md$/i;
const CHANGESETS_FRONTMATTER_RE = /\s*---([^]*?)\n\s*---\s*(?:\n|$)/;

const WORKSPACE_FILE = "pnpm-workspace.yaml";
const workspaceSchema = z.object({ packages: z.array(z.string()).min(1) });
const manifestSchema = z.object({ name: z.string().min(1) });
const BUMPS = ["major", "minor", "patch", "none"] as const;
const packageListSchema = z.record(z.string(), z.enum(BUMPS));

function basenameOf(file: string): string {
  const i = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  return i === -1 ? file : file.slice(i + 1);
}

function splitFrontmatter(source: string): {
  frontmatter: string;
  body: string;
  bodyStartLine: number;
} {
  const lines = source.split("\n");
  if (lines[0]?.trim() !== "---") {
    return { frontmatter: "", body: source, bodyStartLine: 1 };
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      return {
        frontmatter: lines.slice(1, i).join("\n"),
        body: lines.slice(i + 1).join("\n"),
        bodyStartLine: i + 2,
      };
    }
  }
  return { frontmatter: "", body: source, bodyStartLine: 1 };
}

function parseFrontmatterPackages(frontmatter: string): string[] {
  const names: string[] = [];
  for (const line of frontmatter.split("\n")) {
    const m = FRONTMATTER_PKG_RE.exec(line);
    if (m !== null) names.push(m[1]);
  }
  return names;
}

export function discoverPublishedBinaries(packagesDir: string): Set<string> {
  const published = new Set<string>();
  let entries: string[];
  try {
    entries = readdirSync(packagesDir);
  } catch {
    return published;
  }
  for (const entry of entries) {
    const manifestPath = join(packagesDir, entry, "package.json");
    let raw: string;
    try {
      if (!statSync(manifestPath).isFile()) continue;
      raw = readFileSync(manifestPath, "utf-8");
    } catch {
      continue;
    }
    let pkg: { name?: unknown; bin?: unknown; private?: unknown };
    try {
      pkg = JSON.parse(raw) as typeof pkg;
    } catch {
      console.warn(`check-changeset-userfacing: skipping unparseable manifest ${manifestPath}`);
      continue;
    }
    const hasBin =
      pkg.bin != null &&
      (typeof pkg.bin === "string"
        ? pkg.bin.length > 0
        : typeof pkg.bin === "object" && Object.keys(pkg.bin as object).length > 0);
    const isPublic = pkg.private !== true;
    if (hasBin && isPublic && typeof pkg.name === "string" && pkg.name.length > 0) {
      published.add(pkg.name);
    }
  }
  return published;
}

export function discoverUserFacingReleaseTargets(packagesDir: string): Set<string> {
  return new Set([...discoverPublishedBinaries(packagesDir), ...INDEPENDENT_RELEASE_TARGETS]);
}

function findHitsInChangesetFile(file: string, published: ReadonlySet<string>): ChangesetHit[] {
  if (NON_CHANGESET_BASENAMES.has(basenameOf(file))) return [];
  const source = readFileSync(file, "utf-8");
  if (isSkippedFile(source)) return [];

  const { frontmatter, body, bodyStartLine } = splitFrontmatter(source);

  const bodyLines = body.split("\n");
  const named = parseFrontmatterPackages(frontmatter);
  const hasReleaseTarget = named.some((name) => published.has(name));
  const hits: ChangesetHit[] = [];
  let reportedRouting = false;
  for (let i = 0; i < bodyLines.length; i++) {
    const marker = USER_FACING_RE.exec(bodyLines[i]);
    if (marker === null) continue;
    let content = bodyLines[i].slice(marker.index + marker[0].length).trim();
    if (content === "") content = bodyLines[i + 1]?.trim() ?? "";
    const structural =
      /^(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|[-*+]\s|\d+[.)]\s|>|\||<!--|(?:-\s*){3,}$|(?:_\s*){3,}$|(?:\*\s*){3,}$)/.test(
        content,
      );
    const substantive =
      !structural && !USER_FACING_RE.test(content) && /[\p{L}\p{N}]/u.test(content);
    const location = {
      file,
      line: bodyStartLine + i,
      column: marker.index + 1,
      namedPackages: named,
    };
    if (!substantive) hits.push({ ...location, reason: "empty-user-facing" });
    if (!hasReleaseTarget && !reportedRouting) {
      hits.push({ ...location, reason: "missing-release-target" });
      reportedRouting = true;
    }
  }
  return hits;
}

export function findChangesetHits(
  files: readonly string[],
  packagesDir = "packages",
): ChangesetHit[] {
  const releaseTargets = discoverUserFacingReleaseTargets(packagesDir);
  const out: ChangesetHit[] = [];
  for (const file of files) {
    if (MD_EXTS.has(ext(file))) {
      out.push(...findHitsInChangesetFile(file, releaseTargets));
    }
  }
  return out;
}

export function discoverWorkspacePackages(rootDir: string): Set<string> {
  const workspace = workspaceSchema.parse(
    parse(readFileSync(join(rootDir, WORKSPACE_FILE), "utf-8")),
  );
  const manifests = globSync(
    workspace.packages.map((pattern) => `${pattern}/package.json`),
    { cwd: rootDir, exclude: ["**/node_modules/**"] },
  );
  return new Set(
    manifests.map(
      (manifest) =>
        manifestSchema.parse(
          JSON.parse(readFileSync(join(rootDir, manifest), "utf-8").replace(/^\uFEFF/, "")),
        ).name,
    ),
  );
}

function findPackageNameHitsInFile(
  file: string,
  workspacePackages: ReadonlySet<string>,
): PackageNameHit[] {
  const unreadable = (detail: string): PackageNameHit[] => [
    { file, reason: "unreadable-package-list", detail },
  ];
  const packageList = CHANGESETS_FRONTMATTER_RE.exec(readFileSync(file, "utf-8"))?.[1];
  if (packageList === undefined) return unreadable('no package list between two "---" lines');
  let parsed: unknown;
  try {
    parsed = parse(packageList.replace(/\r\n?/g, "\n").trimEnd(), { merge: true });
  } catch (error) {
    return unreadable(String(error).split("\n")[0].replace(/:$/, ""));
  }
  if (!parsed) return [];
  const releases = packageListSchema.safeParse(parsed);
  if (!releases.success) {
    return unreadable(`each line needs a package and one of these bumps: ${BUMPS.join(", ")}`);
  }
  return Object.keys(releases.data)
    .filter((packageName) => !workspacePackages.has(packageName))
    .map((packageName) => ({ file, reason: "unknown-package", packageName }));
}

export function findPackageNameHits(
  files: readonly string[],
  workspacePackages: ReadonlySet<string>,
): PackageNameHit[] {
  return files
    .filter((file) => ext(file) === ".md" && !CHANGESETS_README_RE.test(basenameOf(file)))
    .flatMap((file) => findPackageNameHitsInFile(file, workspacePackages));
}

export function formatPackageNameHit(
  hit: PackageNameHit,
  workspacePackages: ReadonlySet<string>,
): string {
  const problem =
    hit.reason === "unknown-package"
      ? `names "${hit.packageName}", which is not a package in this workspace`
      : `has a package list that changesets cannot read (${hit.detail})`;
  return `${hit.file}  ${problem}; allowed packages: ${[...workspacePackages].sort().join(", ")}`;
}

const DEFAULT_SCAN_PATHS: readonly string[] = [".changeset"];
const DEFAULT_PACKAGES_DIR = "packages";

function formatHit(hit: ChangesetHit): string {
  if (hit.reason === "empty-user-facing") {
    return `${hit.file}:${hit.line}:${hit.column}  User-facing: requires substantive release-note text`;
  }
  const named =
    hit.namedPackages.length > 0
      ? hit.namedPackages.map((n) => `"${n}"`).join(", ")
      : "(no packages named)";
  return (
    `${hit.file}:${hit.line}:${hit.column}  has a User-facing line but names no release target ` +
    `— named ${named}; add the affected npm binary or @enduragent/desktop to the frontmatter package list`
  );
}

function reportPackageNameHits(
  hits: readonly PackageNameHit[],
  workspacePackages: ReadonlySet<string>,
): void {
  if (hits.length === 0) return;
  console.error(`check-changeset-userfacing: ${hits.length} package name violation(s) found:`);
  for (const hit of hits) console.error("  " + formatPackageNameHit(hit, workspacePackages));
  console.error(
    "\n`changeset version` fails on these, so no Version Packages PR can be opened or updated. " +
      "Correct the package list at the top of the changeset.",
  );
}

function reportUserFacingHits(
  hits: readonly ChangesetHit[],
  releaseTargets: ReadonlySet<string>,
): void {
  if (hits.length === 0) return;
  console.error(`check-changeset-userfacing: ${hits.length} User-facing violation(s) found:`);
  for (const hit of hits) console.error("  " + formatHit(hit));
  console.error(
    "\nA `User-facing:` line needs substantive text and a user-facing release target: an npm binary " +
      "or the independently released @enduragent/desktop app. " +
      `Currently: ${[...releaseTargets].sort().join(", ") || "none"}. ` +
      "Add it to the changeset frontmatter, or drop the User-facing line if the change " +
      "is pure infra. See AGENTS.md.",
  );
}

export function main(argv: readonly string[]): number {
  const args = nonFlagArgs(argv);
  const inputPaths = args.length > 0 ? args : DEFAULT_SCAN_PATHS;

  const files: string[] = [];
  for (const p of inputPaths) collectFiles(p, files);

  const changesetFiles = files.filter((f) => MD_EXTS.has(ext(f)));
  if (changesetFiles.length === 0) {
    console.log("check-changeset-userfacing: no changesets in scope.");
    return 0;
  }

  const workspacePackages = discoverWorkspacePackages(".");
  const packageNameHits = findPackageNameHits(changesetFiles, workspacePackages);
  const releaseTargets = discoverUserFacingReleaseTargets(DEFAULT_PACKAGES_DIR);
  const userFacingHits = findChangesetHits(changesetFiles, DEFAULT_PACKAGES_DIR);
  if (packageNameHits.length === 0 && userFacingHits.length === 0) {
    console.log(
      `check-changeset-userfacing: ${changesetFiles.length} changeset(s) clean ` +
        `(release targets: ${[...releaseTargets].sort().join(", ") || "none"}).`,
    );
    return 0;
  }
  reportPackageNameHits(packageNameHits, workspacePackages);
  reportUserFacingHits(userFacingHits, releaseTargets);
  return 1;
}

runGateCli(import.meta.url, main);
