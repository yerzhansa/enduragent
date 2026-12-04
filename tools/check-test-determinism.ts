import * as ts from "typescript";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { TS_EXTS, collectFiles, ext, nonFlagArgs, runGateCli } from "./lint-fs.js";

export type TestDeterminismRule = "unrestored-fake-timers" | "vitest-isolation-weakened";

export interface TestDeterminismHit {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: TestDeterminismRule;
  readonly detail: string;
  readonly fix: string;
}

const SCAN_ROOTS = ["packages", "apps", "tools"] as const;
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

function normalizedRel(root: string, file: string): string {
  return relative(root, file).replaceAll("\\", "/");
}

function lineCol(sf: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return { line: lc.line + 1, column: lc.character + 1 };
}

function isViCall(node: ts.CallExpression, method: string): boolean {
  return (
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "vi" &&
    node.expression.name.text === method
  );
}

function resolveRelativeTsFile(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const cleaned = specifier.replace(/\.[cm]?js$/u, "");
  const base = resolve(dirname(fromFile), cleaned);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (existsSync(candidate) && TS_EXTS.has(ext(candidate))) {
      return candidate;
    }
  }
  return null;
}

function fileCallsUseRealTimers(file: string, visited: Set<string>): boolean {
  if (visited.has(file)) return false;
  visited.add(file);
  const source = readFileSync(file, "utf8");
  if (!source.includes("useRealTimers")) {
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
    let foundInImport = false;
    function scanImports(node: ts.Node): void {
      if (foundInImport) return;
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
        const target = resolveRelativeTsFile(file, node.moduleSpecifier.text);
        if (target !== null && fileCallsUseRealTimers(target, visited)) {
          foundInImport = true;
        }
      }
      ts.forEachChild(node, scanImports);
    }
    scanImports(sf);
    return foundInImport;
  }

  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
  let hasCall = false;
  function visit(node: ts.Node): void {
    if (hasCall) return;
    if (ts.isCallExpression(node) && isViCall(node, "useRealTimers")) {
      hasCall = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return hasCall;
}

export function findFakeTimerHits(root: string, files: readonly string[]): TestDeterminismHit[] {
  const hits: TestDeterminismHit[] = [];
  for (const file of files) {
    if (!TEST_FILE_RE.test(file) || !TS_EXTS.has(ext(file))) continue;
    const source = readFileSync(file, "utf8");
    if (!source.includes("useFakeTimers")) continue;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
    let firstFakePos: { line: number; column: number } | undefined;
    let hasDirectRestore = false;

    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        if (isViCall(node, "useFakeTimers") && firstFakePos === undefined) {
          firstFakePos = lineCol(sf, node);
        } else if (isViCall(node, "useRealTimers")) {
          hasDirectRestore = true;
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);

    if (firstFakePos !== undefined && !hasDirectRestore) {
      const restoredByHelper = fileCallsUseRealTimers(file, new Set<string>());
      if (!restoredByHelper) {
        hits.push({
          file: normalizedRel(root, file),
          line: firstFakePos.line,
          column: firstFakePos.column,
          rule: "unrestored-fake-timers",
          detail: "test calls vi.useFakeTimers() without restoring real timers",
          fix: "call vi.useRealTimers() in afterEach or a finally block",
        });
      }
    }
  }
  return hits;
}

export function findVitestConfigHits(
  root: string,
  configFiles: readonly string[],
): TestDeterminismHit[] {
  const hits: TestDeterminismHit[] = [];
  for (const file of configFiles) {
    if (!existsSync(file)) continue;
    const rel = normalizedRel(root, file);
    const source = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
    let hasForksPool = false;
    let hasIsolateTrue = false;

    function visit(node: ts.Node): void {
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
        const key = node.name.text;
        if (key === "isolate") {
          if (node.initializer.kind === ts.SyntaxKind.FalseKeyword) {
            const pos = lineCol(sf, node);
            hits.push({
              file: rel,
              line: pos.line,
              column: pos.column,
              rule: "vitest-isolation-weakened",
              detail:
                "vitest config sets isolate: false, which leaks fake timers and module singletons across files",
              fix: 'pin isolate: true and pool: "forks"',
            });
          } else if (node.initializer.kind === ts.SyntaxKind.TrueKeyword) {
            hasIsolateTrue = true;
          }
        } else if (key === "pool" && ts.isStringLiteralLike(node.initializer)) {
          if (node.initializer.text === "forks") {
            hasForksPool = true;
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);

    if (rel === "vitest.config.ts" && (!hasForksPool || !hasIsolateTrue)) {
      hits.push({
        file: rel,
        line: 1,
        column: 1,
        rule: "vitest-isolation-weakened",
        detail: 'root vitest.config.ts must pin pool: "forks" and isolate: true',
        fix: 'set pool: "forks" and isolate: true in test config',
      });
    }
  }
  return hits;
}

export function main(argv: readonly string[]): number {
  const root = nonFlagArgs(argv)[0] ?? ".";
  const files: string[] = [];
  for (const sub of SCAN_ROOTS) {
    const dir = join(root, sub);
    if (existsSync(dir)) collectFiles(dir, files);
  }
  const testFiles = files.filter((file) => TEST_FILE_RE.test(file) && TS_EXTS.has(ext(file)));
  const vitestConfigs = [
    join(root, "vitest.config.ts"),
    ...files.filter((file) => /(?:^|\/)vitest(?:\.[^/]+)?\.config\.[cm]?[jt]s$/u.test(file)),
  ].filter((file) => existsSync(file));

  const hits = [
    ...findFakeTimerHits(root, testFiles),
    ...findVitestConfigHits(root, vitestConfigs),
  ];

  if (hits.length === 0) {
    console.log(
      `check-test-determinism: ${testFiles.length} test file(s) and ${vitestConfigs.length} vitest config(s) clean.`,
    );
    return 0;
  }

  console.error(`check-test-determinism: ${hits.length} violation(s) found:`);
  for (const hit of hits) {
    console.error(
      `  ${hit.file}:${hit.line}:${hit.column}  [${hit.rule}] ${hit.detail} — ${hit.fix}`,
    );
  }
  return 1;
}

runGateCli(import.meta.url, main);
