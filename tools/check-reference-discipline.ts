import * as ts from "typescript";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TS_EXTS, collectFiles, ext, nonFlagArgs, runGateCli } from "./lint-fs.js";

export type ReferenceDisciplineRule =
  | "direct-schema-parse"
  | "hardcoded-athlete-home"
  | "raw-json-io"
  | "metric-in-operator"
  | "unpaired-math-critical";

export interface ReferenceDisciplineHit {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: ReferenceDisciplineRule;
  readonly detail: string;
  readonly fix: string;
}

const DIRECT_PARSE_SCHEMAS: ReadonlyMap<string, string> = new Map([
  ["ActivitySchema", "parseRenamedActivity"],
  ["WellnessDaySchema", "decodeWellnessRow"],
]);

const HARDCODED_HOME_PATTERNS: readonly RegExp[] = [
  /\.cycling-coach\b/u,
  /\.enduragent\/cycling\b/u,
];

const RENAME_BOUNDARY_SUFFIXES: readonly string[] = [
  "packages/core/src/reference/sync/rename-tp-fields.ts",
  "packages/kernel/src/reference/local-bundle.ts",
  "packages/kernel/src/reference/entry/local-bundle.ts",
];

function normalizedRel(root: string, file: string): string {
  return relative(root, file).replaceAll("\\", "/");
}

function lineCol(sf: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return { line: lc.line + 1, column: lc.character + 1 };
}

function isCallToIdent(node: ts.Expression, name: string): boolean {
  if (ts.isIdentifier(node)) return node.text === name;
  if (ts.isPropertyAccessExpression(node)) return node.name.text === name;
  return false;
}

function scanSyncAndReference(root: string, file: string): ReferenceDisciplineHit[] {
  const rel = normalizedRel(root, file);
  const inCoreRef = rel.startsWith("packages/core/src/reference/");
  const inKernelRef = rel.startsWith("packages/kernel/src/reference/");
  const inSyncIntervals = rel.startsWith("packages/sync-intervals-icu/src/");
  const inKernelMetrics = rel.startsWith("packages/kernel/src/reference/metrics/");
  if (!inCoreRef && !inKernelRef && !inSyncIntervals) return [];

  const isRenameBoundary = RENAME_BOUNDARY_SUFFIXES.some((suffix) => rel.endsWith(suffix));
  const source = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
  const hits: ReferenceDisciplineHit[] = [];

  function visit(node: ts.Node): void {
    if ((inCoreRef || inSyncIntervals) && !isRenameBoundary && ts.isCallExpression(node)) {
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression)
      ) {
        const schemaName = node.expression.expression.text;
        const methodName = node.expression.name.text;
        const replacement = DIRECT_PARSE_SCHEMAS.get(schemaName);
        if (replacement !== undefined && (methodName === "parse" || methodName === "safeParse")) {
          const pos = lineCol(sf, node);
          hits.push({
            file: rel,
            line: pos.line,
            column: pos.column,
            rule: "direct-schema-parse",
            detail: `${schemaName}.${methodName}(...) bypasses the intervals.icu anti-corruption layer`,
            fix: `route through ${replacement} from @enduragent/kernel/reference/local-bundle`,
          });
        }
      }
    }

    if ((inCoreRef || inKernelRef) && ts.isStringLiteralLike(node)) {
      for (const pattern of HARDCODED_HOME_PATTERNS) {
        if (pattern.test(node.text)) {
          const pos = lineCol(sf, node);
          hits.push({
            file: rel,
            line: pos.line,
            column: pos.column,
            rule: "hardcoded-athlete-home",
            detail: `hardcoded athlete home path "${node.text}"`,
            fix: "resolve via getCoachHome / referenceDataDir instead",
          });
          break;
        }
      }
    }

    if (inCoreRef && ts.isCallExpression(node)) {
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "JSON" &&
        node.expression.name.text === "parse" &&
        node.arguments.length > 0
      ) {
        const arg0 = node.arguments[0];
        if (
          arg0 !== undefined &&
          ts.isCallExpression(arg0) &&
          isCallToIdent(arg0.expression, "readFileSync")
        ) {
          const pos = lineCol(sf, node);
          hits.push({
            file: rel,
            line: pos.line,
            column: pos.column,
            rule: "raw-json-io",
            detail: "direct JSON.parse(readFileSync(...)) bypasses strict schema validation",
            fix: "use safeReadJson from packages/core/src/io/safe-read-json.ts",
          });
        }
      }
      if (isCallToIdent(node.expression, "writeFileSync") && node.arguments.length >= 2) {
        const arg1 = node.arguments[1];
        if (
          arg1 !== undefined &&
          ts.isCallExpression(arg1) &&
          ts.isPropertyAccessExpression(arg1.expression) &&
          ts.isIdentifier(arg1.expression.expression) &&
          arg1.expression.expression.text === "JSON" &&
          arg1.expression.name.text === "stringify"
        ) {
          const pos = lineCol(sf, node);
          hits.push({
            file: rel,
            line: pos.line,
            column: pos.column,
            rule: "raw-json-io",
            detail: "direct writeFileSync(..., JSON.stringify(...)) is non-atomic",
            fix: "use atomicWriteJson from packages/core/src/io/atomic-write-json.ts",
          });
        }
      }
    }

    if (
      inKernelMetrics &&
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.InKeyword &&
      ts.isStringLiteralLike(node.left)
    ) {
      const pos = lineCol(sf, node);
      hits.push({
        file: rel,
        line: pos.line,
        column: pos.column,
        rule: "metric-in-operator",
        detail: `string-literal 'in' check (${node.left.getText(sf)} in ...) treats present-undefined keys as populated`,
        fix: "use optional chaining (obj.field) or an explicit === undefined check",
      });
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return hits;
}

function scanMathCriticalPairing(root: string, file: string): ReferenceDisciplineHit[] {
  const rel = normalizedRel(root, file);
  if (!rel.startsWith("packages/") || !rel.includes("/tests/")) return [];
  if (
    rel.endsWith("tests/helpers/reference-arbitraries.ts") ||
    rel.endsWith("tests/helpers/math-critical-options.ts")
  ) {
    return [];
  }

  const source = readFileSync(file, "utf8");
  if (!source.includes("MATH_CRITICAL_RUNS") && !source.includes("MATH_CRITICAL_TIMEOUT_MS")) {
    return [];
  }

  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
  let runsPos: { line: number; column: number } | undefined;
  let timeoutPos: { line: number; column: number } | undefined;

  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node)) {
      if (node.text === "MATH_CRITICAL_RUNS" && runsPos === undefined) {
        runsPos = lineCol(sf, node);
      } else if (node.text === "MATH_CRITICAL_TIMEOUT_MS" && timeoutPos === undefined) {
        timeoutPos = lineCol(sf, node);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);

  if (runsPos !== undefined && timeoutPos === undefined) {
    return [
      {
        file: rel,
        line: runsPos.line,
        column: runsPos.column,
        rule: "unpaired-math-critical",
        detail: "MATH_CRITICAL_RUNS used without MATH_CRITICAL_TIMEOUT_MS",
        fix: "pass both MATH_CRITICAL_RUNS and MATH_CRITICAL_TIMEOUT_MS, or spread MATH_CRITICAL_FC_OPTIONS",
      },
    ];
  }
  if (timeoutPos !== undefined && runsPos === undefined) {
    return [
      {
        file: rel,
        line: timeoutPos.line,
        column: timeoutPos.column,
        rule: "unpaired-math-critical",
        detail: "MATH_CRITICAL_TIMEOUT_MS used without MATH_CRITICAL_RUNS",
        fix: "pass both MATH_CRITICAL_RUNS and MATH_CRITICAL_TIMEOUT_MS, or spread MATH_CRITICAL_FC_OPTIONS",
      },
    ];
  }
  return [];
}

export function findReferenceDisciplineHits(
  root: string,
  files: readonly string[],
): ReferenceDisciplineHit[] {
  const hits: ReferenceDisciplineHit[] = [];
  for (const file of files) {
    if (!TS_EXTS.has(ext(file))) continue;
    hits.push(...scanSyncAndReference(root, file));
    hits.push(...scanMathCriticalPairing(root, file));
  }
  return hits;
}

export function main(argv: readonly string[]): number {
  const root = nonFlagArgs(argv)[0] ?? ".";
  const roots = [
    join(root, "packages/core/src/reference"),
    join(root, "packages/kernel/src/reference"),
    join(root, "packages/sync-intervals-icu/src"),
    join(root, "packages/core/tests"),
    join(root, "packages/kernel/tests"),
  ];
  const files: string[] = [];
  for (const dir of roots) {
    if (existsSync(dir)) collectFiles(dir, files);
  }
  const tsFiles = files.filter((file) => TS_EXTS.has(ext(file)));
  const hits = findReferenceDisciplineHits(root, tsFiles);
  if (hits.length === 0) {
    console.log(`check-reference-discipline: ${tsFiles.length} file(s) clean.`);
    return 0;
  }
  console.error(`check-reference-discipline: ${hits.length} violation(s) found:`);
  for (const hit of hits) {
    console.error(
      `  ${hit.file}:${hit.line}:${hit.column}  [${hit.rule}] ${hit.detail} — ${hit.fix}`,
    );
  }
  return 1;
}

runGateCli(import.meta.url, main);
