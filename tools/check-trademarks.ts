// trademark-lint:skip-file
import * as ts from "typescript";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { TS_EXTS, ext, collectFiles, makeSkipCheck, nonFlagArgs, runGateCli } from "./lint-fs.js";

export interface TrademarkHit {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly token: string;
}

export const FORBIDDEN_TOKENS: Readonly<Record<string, string>> = Object.freeze({
  CTL: "Fitness",
  ATL: "Fatigue",
  TSB: "Form",
  TSS: "Load",
  IF: "Intensity",
  NP: "weighted average power",
  "Normalized Power": "weighted average power",
  "norm power": "weighted avg power",
  "Norm power": "weighted avg power",
  "Norm Power": "weighted avg power",
});

const MD_EXTS = new Set([".md", ".mdx"]);

function buildTokenRegex(): RegExp {
  const parts = Object.keys(FORBIDDEN_TOKENS).map((token) => {
    if (/\s/.test(token)) {
      return token.replace(/\s+/g, "\\s+");
    }
    return `\\b${token}\\b`;
  });
  return new RegExp(`(${parts.join("|")})`, "g");
}

const TOKEN_RE = buildTokenRegex();

function* matchInText(
  text: string,
  baseOffset: number,
): Generator<{ offset: number; token: string }> {
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    yield { offset: baseOffset + m.index, token: m[1] };
  }
}

const SKIP_DIRECTIVE = "trademark-lint:skip-file";

const isSkippedFile = makeSkipCheck(SKIP_DIRECTIVE);

const SKIP_LINE_DIRECTIVE = "trademark-lint:skip-line";
const SKIP_NEXT_LINE_DIRECTIVE = "trademark-lint:skip-next-line";

function computeMdSkippedLines(source: string): ReadonlySet<number> {
  const skipped = new Set<number>();
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    if (lines[i].includes(SKIP_LINE_DIRECTIVE)) skipped.add(lineNo);
    if (lines[i].includes(SKIP_NEXT_LINE_DIRECTIVE)) skipped.add(lineNo + 1);
  }
  return skipped;
}

function findHitsInTsFile(file: string): TrademarkHit[] {
  const source = readFileSync(file, "utf-8");
  if (isSkippedFile(source)) return [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
  const hits: TrademarkHit[] = [];

  function recordHit(offset: number, token: string) {
    const lc = sf.getLineAndCharacterOfPosition(offset);
    hits.push({ file, line: lc.line + 1, column: lc.character + 1, token });
  }

  function visit(node: ts.Node): void {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const text = node.text;
      const contentStart = node.getStart(sf) + 1;
      for (const hit of matchInText(text, contentStart)) {
        recordHit(hit.offset, hit.token);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  const scanner = ts.createScanner(
    ts.ScriptTarget.ESNext,
    false,
    ts.LanguageVariant.Standard,
    source,
  );
  let kind: ts.SyntaxKind;
  while ((kind = scanner.scan()) !== ts.SyntaxKind.EndOfFileToken) {
    if (
      kind === ts.SyntaxKind.SingleLineCommentTrivia ||
      kind === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      const start = scanner.getTokenPos();
      const text = scanner.getTokenText();
      for (const hit of matchInText(text, start)) {
        recordHit(hit.offset, hit.token);
      }
    }
  }

  return hits;
}

function findHitsInMdFile(file: string): TrademarkHit[] {
  const source = readFileSync(file, "utf-8");
  if (isSkippedFile(source)) return [];
  const stripped = source.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, " "));

  const skippedLines = computeMdSkippedLines(source);

  const hits: TrademarkHit[] = [];
  const lineStarts: number[] = [0];
  for (let i = 0; i < stripped.length; i++) {
    if (stripped[i] === "\n") lineStarts.push(i + 1);
  }
  function offsetToLineCol(offset: number): { line: number; column: number } {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - lineStarts[lo] + 1 };
  }

  for (const hit of matchInText(stripped, 0)) {
    const { line, column } = offsetToLineCol(hit.offset);
    if (skippedLines.has(line)) continue;
    hits.push({ file, line, column, token: hit.token });
  }
  return hits;
}

export function findTrademarkHits(files: readonly string[]): TrademarkHit[] {
  const out: TrademarkHit[] = [];
  for (const file of files) {
    const fileExt = ext(file);
    if (TS_EXTS.has(fileExt)) {
      out.push(...findHitsInTsFile(file));
    } else if (MD_EXTS.has(fileExt)) {
      out.push(...findHitsInMdFile(file));
    }
  }
  return out;
}

function formatHit(hit: TrademarkHit): string {
  const sub = FORBIDDEN_TOKENS[hit.token];
  return `${hit.file}:${hit.line}:${hit.column}  forbidden token "${hit.token}" — use "${sub}" instead`;
}

const DEFAULT_SCAN_PATHS: readonly string[] = ["packages", "apps", "tools"];

export function main(argv: readonly string[]): number {
  const args = nonFlagArgs(argv);
  const inputPaths = args.length > 0 ? args : DEFAULT_SCAN_PATHS;
  const collected: string[] = [];
  for (const p of inputPaths) collectFiles(p, collected);
  const files = collected.filter((f) => basename(f) !== "CHANGELOG.md");

  if (files.length === 0) {
    console.log("check-trademarks: no lintable files in scope.");
    return 0;
  }
  const hits = findTrademarkHits(files);
  if (hits.length === 0) {
    console.log(`check-trademarks: ${files.length} file(s) clean.`);
    return 0;
  }
  console.error(`check-trademarks: ${hits.length} forbidden trademark token(s) found:`);
  for (const hit of hits) {
    console.error("  " + formatHit(hit));
  }
  console.error(
    "\nUse these words instead: Fitness, Fatigue, Form, Load, Intensity, weighted average power.",
  );
  return 1;
}

runGateCli(import.meta.url, main);
