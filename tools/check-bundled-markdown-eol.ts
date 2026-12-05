import * as ts from "typescript";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { isTestPath } from "./check-code-quality.js";
import { TS_EXTS, ext, nonFlagArgs, runGateCli } from "./lint-fs.js";

const GATE = "check-bundled-markdown-eol";
const PACKAGE_ROOTS = ["packages", "apps"] as const;
const PACKAGE_DIR = /^(?:packages|apps)\/[^/]+/u;
const TSUP_CONFIG = /^(?:packages|apps)\/[^/]+\/tsup\.config\.[cm]?[jt]s$/u;
const PACKAGE_MANIFEST = /^(?:packages|apps)\/[^/]+\/package\.json$/u;
const MARKDOWN_TEXT_LOADER = /["']\.md["']\s*:\s*["']text["']/u;
const SKILLS_CODEGEN = "generate-sport-skills.ts";
const LF_STATES: ReadonlySet<string> = new Set(["lf", "none"]);
const SPAWN_BUFFER = 64 * 1024 * 1024;

export interface BundledMarkdown {
  readonly files: readonly string[];
  readonly loaderConfigsWithoutFiles: readonly string[];
}

export interface LineEndingProblem {
  readonly file: string;
  readonly reason: string;
}

function gitOutput(root: string, args: readonly string[]): string {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: SPAWN_BUFFER });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} exited ${result.status}: ${result.stderr}`);
  }
  return result.stdout;
}

function nulFields(output: string): string[] {
  return output.split("\0").filter((field) => field !== "");
}

function moduleSpecifier(node: ts.Node): string | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteralLike(node.moduleSpecifier)
  ) {
    return node.moduleSpecifier.text;
  }
  if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    node.arguments[0] !== undefined &&
    ts.isStringLiteralLike(node.arguments[0])
  ) {
    return node.arguments[0].text;
  }
  return undefined;
}

function relativeMarkdownImports(file: string, source: string): string[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
  const imports: string[] = [];
  const visit = (node: ts.Node): void => {
    const specifier = moduleSpecifier(node)?.split(/[?#]/u)[0];
    if (specifier?.startsWith(".") === true && specifier.endsWith(".md")) {
      imports.push(posix.join(posix.dirname(file), specifier));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return imports;
}

function packageDir(file: string): string | undefined {
  return PACKAGE_DIR.exec(file)?.[0];
}

function readTracked(root: string, file: string): string {
  return readFileSync(join(root, file), "utf8");
}

function importedMarkdown(root: string, tracked: readonly string[]): string[] {
  return tracked
    .filter((file) => TS_EXTS.has(ext(file)) && !isTestPath(file) && existsSync(join(root, file)))
    .flatMap((file) => {
      const source = readTracked(root, file);
      return source.includes(".md") ? relativeMarkdownImports(file, source) : [];
    });
}

function codegenSkills(root: string, tracked: readonly string[]): string[] {
  const skillDirs = tracked
    .filter((file) => PACKAGE_MANIFEST.test(file))
    .filter((manifest) => readTracked(root, manifest).includes(SKILLS_CODEGEN))
    .map((manifest) => `${posix.dirname(manifest)}/skills`);
  return tracked.filter((file) => file.endsWith(".md") && skillDirs.includes(posix.dirname(file)));
}

export function findBundledMarkdown(root: string): BundledMarkdown {
  const tracked = nulFields(gitOutput(root, ["ls-files", "-z", "--", ...PACKAGE_ROOTS]));
  const files = [
    ...new Set([...importedMarkdown(root, tracked), ...codegenSkills(root, tracked)]),
  ].sort();
  const loaderConfigsWithoutFiles = tracked
    .filter((file) => TSUP_CONFIG.test(file))
    .filter((config) => MARKDOWN_TEXT_LOADER.test(readTracked(root, config)))
    .filter((config) => !files.some((file) => packageDir(file) === packageDir(config)));
  return { files, loaderConfigsWithoutFiles };
}

function checkoutAttributes(root: string, files: readonly string[]): Map<string, string> {
  const fields = nulFields(gitOutput(root, ["check-attr", "-z", "text", "eol", "--", ...files]));
  const attributes = new Map<string, string>();
  for (let index = 0; index + 2 < fields.length; index += 3) {
    attributes.set(`${fields[index]}:${fields[index + 1]}`, fields[index + 2] ?? "");
  }
  return attributes;
}

interface StoredLineEndings {
  readonly index: string;
  readonly worktree: string;
}

function storedLineEndings(root: string, files: readonly string[]): Map<string, StoredLineEndings> {
  const entries = nulFields(gitOutput(root, ["ls-files", "--eol", "-z", "--", ...files]));
  const states = new Map<string, StoredLineEndings>();
  for (const entry of entries) {
    const tab = entry.indexOf("\t");
    const [index = "", worktree = ""] = entry.slice(0, tab).trim().split(/\s+/u);
    states.set(entry.slice(tab + 1), {
      index: index.replace(/^i\//u, ""),
      worktree: worktree.replace(/^w\//u, ""),
    });
  }
  return states;
}

function worktreeProblem(file: string, worktree: string): string | undefined {
  if (worktree === "") return `is missing from the working tree; run \`git checkout -- ${file}\``;
  if (LF_STATES.has(worktree)) return undefined;
  return `is checked out with ${worktree} line endings; delete it and run \`git checkout -- ${file}\``;
}

export function findLineEndingProblems(
  root: string,
  files: readonly string[],
): LineEndingProblem[] {
  if (files.length === 0) return [];
  const attributes = checkoutAttributes(root, files);
  const stored = storedLineEndings(root, files);
  const problems: LineEndingProblem[] = [];
  for (const file of files) {
    const text = attributes.get(`${file}:text`);
    const eol = attributes.get(`${file}:eol`);
    if (eol !== "lf" || text === "unset") {
      problems.push({
        file,
        reason: `checks out without forced LF (text: ${text}, eol: ${eol}); add a \`text eol=lf\` rule that covers it to .gitattributes`,
      });
    }
    const lineEndings = stored.get(file);
    if (lineEndings === undefined) {
      problems.push({ file, reason: "is not tracked by git; add it" });
      continue;
    }
    if (!LF_STATES.has(lineEndings.index)) {
      problems.push({
        file,
        reason: `is stored with ${lineEndings.index} line endings; run \`git add --renormalize -- ${file}\` and commit`,
      });
    }
    const checkedOut = worktreeProblem(file, lineEndings.worktree);
    if (checkedOut !== undefined) problems.push({ file, reason: checkedOut });
  }
  return problems;
}

export function main(argv: readonly string[]): number {
  const root = nonFlagArgs(argv)[0] ?? ".";
  const { files, loaderConfigsWithoutFiles } = findBundledMarkdown(root);
  let failed = false;
  if (files.length === 0) {
    console.error(`${GATE}: found no Markdown that a package build loads as text`);
    failed = true;
  }
  for (const config of loaderConfigsWithoutFiles) {
    console.error(
      `${GATE}: ${config} loads Markdown as text, but none of its Markdown was found; teach ${GATE} how this package imports it`,
    );
    failed = true;
  }
  const problems = findLineEndingProblems(root, files);
  for (const problem of problems) console.error(`  ${problem.file} ${problem.reason}`);
  if (problems.length > 0) {
    console.error(`${GATE}: ${problems.length} problem(s) in bundled Markdown line endings`);
    failed = true;
  }
  if (failed) return 1;
  console.log(`${GATE}: ${files.length} bundled Markdown file(s) check out with LF.`);
  return 0;
}

runGateCli(import.meta.url, main);
