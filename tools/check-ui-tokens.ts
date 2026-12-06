import * as ts from "typescript";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { z } from "zod";
import { TS_EXTS, collectFiles, ext, nonFlagArgs, runGateCli } from "./lint-fs.js";

const RENDERER_SRC_REL = "apps/desktop-renderer/src";
const RENDERER_HTML_FILES = [
  "apps/desktop-renderer/index.html",
  "apps/desktop-renderer/tray.html",
] as const;
const BASELINE_REL = "tools/ui-tokens-baseline.json";

export const UI_TOKEN_RULES = ["font-size", "corner-radius", "raw-color"] as const;
export type UiTokenRuleId = (typeof UI_TOKEN_RULES)[number];

export interface UiTokenViolation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: UiTokenRuleId;
  readonly token: string;
  readonly fix: string;
}

export type UiTokenBaseline = Readonly<Record<UiTokenRuleId, Readonly<Record<string, number>>>>;

const BaselineSchema = z.object({
  "font-size": z.record(z.string(), z.number().int().nonnegative()),
  "corner-radius": z.record(z.string(), z.number().int().nonnegative()),
  "raw-color": z.record(z.string(), z.number().int().nonnegative()),
});

const FONT_SIZE_FIX =
  "use @enduragent/ui font-size classes (text-xs, text-sm, text-base, text-lg, text-xl) or --font-size-* tokens";
const CORNER_RADIUS_FIX =
  "use @enduragent/ui radius classes (rounded-none, rounded-chip, rounded-ctl, rounded-card, rounded-full) or --r-* tokens";
const RAW_COLOR_FIX =
  "use @enduragent/ui semantic color classes (bg-surface, text-ink, border-line, ...) or --* color tokens";

const ARBITRARY_FONT_SIZE_RE = /^text-\[(?:length:)?(?:\d|\.\d|-\d|calc\()/u;
const UNMAPPED_TEXT_SCALE_RE = /^text-[2-9]xl$/u;
const ARBITRARY_RADIUS_RE = /^rounded(?:-(?:t|r|b|l|tl|tr|br|bl|s|e|ss|se|es|ee))?-\[([^\]]+)\]$/u;
const UNMAPPED_RADIUS_SCALE_RE =
  /^rounded(?:-(?:t|r|b|l|tl|tr|br|bl|s|e|ss|se|es|ee))?(?:-(?:xs|2xl|3xl))?$/u;
const COLOR_UTILITY_PREFIX_RE =
  /^(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|caret|accent|decoration|placeholder)-(.+)$/u;
const RAW_COLOR_LITERAL_RE =
  /^(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch)\([^)]*\))$/u;
const RAW_COLOR_FUNCTION_RE = /(?:#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\()/iu;
const TAILWIND_PALETTE_RE =
  /^(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+)?|white|black)(?:\/(?:\d+|\[[^\]]+\]))?$/u;

const CSS_KEYWORDS = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);
const ZERO_RADIUS_VALUES = new Set(["0", "0px", "none", ...CSS_KEYWORDS]);
const SAFE_COLOR_KEYWORDS = new Set(["transparent", "currentcolor", "none", ...CSS_KEYWORDS]);
const INLINE_RADIUS_PROPS = new Set([
  "borderRadius",
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomLeftRadius",
  "borderBottomRightRadius",
  "borderStartStartRadius",
  "borderStartEndRadius",
  "borderEndStartRadius",
  "borderEndEndRadius",
]);
const INLINE_COLOR_PROPS = new Set([
  "color",
  "backgroundColor",
  "borderColor",
  "borderTopColor",
  "borderRightColor",
  "borderBottomColor",
  "borderLeftColor",
  "outlineColor",
  "background",
  "fill",
  "stroke",
]);
const TAILWIND_TOKEN_SHAPE_RE = /^[!@[\]a-z0-9_.:/%(),-]+$/u;
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

function normalizedRel(root: string, file: string): string {
  return relative(root, file).replaceAll("\\", "/");
}

function emptyBaseline(): Record<UiTokenRuleId, Record<string, number>> {
  return {
    "font-size": {},
    "corner-radius": {},
    "raw-color": {},
  };
}

function stripTailwindVariants(token: string): string {
  let depth = 0;
  let lastColon = -1;
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i];
    if (ch === "[") depth += 1;
    else if (ch === "]" && depth > 0) depth -= 1;
    else if (ch === ":" && depth === 0) lastColon = i;
  }
  const core = lastColon === -1 ? token : token.slice(lastColon + 1);
  return core.startsWith("!") ? core.slice(1) : core;
}

function isZeroOrTokenValue(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  return ZERO_RADIUS_VALUES.has(trimmed) || /^var\(--[a-z0-9-]+\)$/u.test(trimmed);
}

function isTokenFontSizeValue(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  return CSS_KEYWORDS.has(trimmed) || /^var\(--[a-z0-9-]+\)$/u.test(trimmed);
}

function isSafeColorValue(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  if (SAFE_COLOR_KEYWORDS.has(trimmed)) return true;
  if (/^var\(--[a-z0-9-]+\)$/u.test(trimmed)) return true;
  if (trimmed.includes("var(--") && !RAW_COLOR_FUNCTION_RE.test(trimmed)) return true;
  return false;
}

function looksLikeClassList(text: string): boolean {
  const tokens = text.trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return false;
  if (tokens.some((token) => !TAILWIND_TOKEN_SHAPE_RE.test(token))) return false;
  return tokens.some((token) => token.includes("-") || token.includes(":"));
}

function inspectUtilityToken(
  token: string,
  allowBareRounded: boolean,
): { readonly rule: UiTokenRuleId; readonly fix: string } | null {
  const core = stripTailwindVariants(token);
  if (ARBITRARY_FONT_SIZE_RE.test(core) || UNMAPPED_TEXT_SCALE_RE.test(core)) {
    return { rule: "font-size", fix: FONT_SIZE_FIX };
  }

  const radiusArb = ARBITRARY_RADIUS_RE.exec(core);
  if (radiusArb !== null) {
    const inner = radiusArb[1] ?? "";
    if (!isZeroOrTokenValue(inner)) {
      return { rule: "corner-radius", fix: CORNER_RADIUS_FIX };
    }
    return null;
  }

  if (UNMAPPED_RADIUS_SCALE_RE.test(core)) {
    const isExplicitSuffix = core.endsWith("-xs") || core.endsWith("-2xl") || core.endsWith("-3xl");
    if (isExplicitSuffix || allowBareRounded) {
      return { rule: "corner-radius", fix: CORNER_RADIUS_FIX };
    }
  }

  const colorMatch = COLOR_UTILITY_PREFIX_RE.exec(core);
  if (colorMatch !== null) {
    const value = colorMatch[1] ?? "";
    if (value.startsWith("[") && value.endsWith("]")) {
      const inner = value.slice(1, -1).trim();
      const withoutHint = inner.startsWith("color:") ? inner.slice(6).trim() : inner;
      if (RAW_COLOR_LITERAL_RE.test(withoutHint) || RAW_COLOR_FUNCTION_RE.test(withoutHint)) {
        return { rule: "raw-color", fix: RAW_COLOR_FIX };
      }
    } else if (TAILWIND_PALETTE_RE.test(value)) {
      return { rule: "raw-color", fix: RAW_COLOR_FIX };
    }
  }

  return null;
}

function lineColAt(
  source: string,
  offset: number,
): { readonly line: number; readonly column: number } {
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < offset; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: offset - lastNewline };
}

function scanClassText(
  file: string,
  fullSource: string,
  text: string,
  textStartOffset: number,
  inClassContext: boolean,
  out: UiTokenViolation[],
): void {
  const allowBareRounded = inClassContext || looksLikeClassList(text);
  const tokenRe = /\S+/gu;
  let match = tokenRe.exec(text);
  while (match !== null) {
    const token = match[0];
    const hit = inspectUtilityToken(token, allowBareRounded);
    if (hit !== null) {
      const pos = lineColAt(fullSource, textStartOffset + match.index);
      out.push({
        file,
        line: pos.line,
        column: pos.column,
        rule: hit.rule,
        token,
        fix: hit.fix,
      });
    }
    match = tokenRe.exec(text);
  }
}

function isInClassContext(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (ts.isJsxAttribute(current)) {
      return ts.isIdentifier(current.name) && current.name.text === "className";
    }
    if (ts.isCallExpression(current) && ts.isIdentifier(current.expression)) {
      if (current.expression.text === "cn" || current.expression.text === "clsx") return true;
    }
    if (
      ts.isStatement(current) ||
      ts.isFunctionLike(current) ||
      ts.isJsxElement(current) ||
      ts.isJsxSelfClosingElement(current)
    ) {
      return false;
    }
    current = current.parent;
  }
  return false;
}

function propertyNameText(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text;
  }
  return null;
}

function literalValue(expr: ts.Expression): string | null {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  if (ts.isNumericLiteral(expr)) {
    return expr.text;
  }
  return null;
}

function scanInlineStyleObject(
  file: string,
  sf: ts.SourceFile,
  obj: ts.ObjectLiteralExpression,
  out: UiTokenViolation[],
): void {
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = propertyNameText(prop.name);
    if (key === null) continue;
    const raw = literalValue(prop.initializer);
    if (raw === null) continue;
    const lc = sf.getLineAndCharacterOfPosition(prop.getStart(sf));
    if (key === "fontSize" && !isTokenFontSizeValue(raw)) {
      out.push({
        file,
        line: lc.line + 1,
        column: lc.character + 1,
        rule: "font-size",
        token: `fontSize: ${JSON.stringify(raw)}`,
        fix: FONT_SIZE_FIX,
      });
    } else if (INLINE_RADIUS_PROPS.has(key) && !isZeroOrTokenValue(raw)) {
      out.push({
        file,
        line: lc.line + 1,
        column: lc.character + 1,
        rule: "corner-radius",
        token: `${key}: ${JSON.stringify(raw)}`,
        fix: CORNER_RADIUS_FIX,
      });
    } else if (INLINE_COLOR_PROPS.has(key) && !isSafeColorValue(raw)) {
      out.push({
        file,
        line: lc.line + 1,
        column: lc.character + 1,
        rule: "raw-color",
        token: `${key}: ${JSON.stringify(raw)}`,
        fix: RAW_COLOR_FIX,
      });
    }
  }
}

function scanTsFile(rel: string, source: string, out: UiTokenViolation[]): void {
  const kind = rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(rel, source, ts.ScriptTarget.ESNext, true, kind);

  function visit(node: ts.Node): void {
    if (
      ts.isJsxAttribute(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "style" &&
      node.initializer !== undefined &&
      ts.isJsxExpression(node.initializer) &&
      node.initializer.expression !== undefined &&
      ts.isObjectLiteralExpression(node.initializer.expression)
    ) {
      scanInlineStyleObject(rel, sf, node.initializer.expression, out);
      return;
    }

    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (
        node.parent !== undefined &&
        (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent))
      ) {
        return;
      }
      const start = node.getStart(sf) + 1;
      scanClassText(rel, source, node.text, start, isInClassContext(node), out);
      return;
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
}

function stripCssCommentsPreservingOffsets(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, " "));
}

function scanCssFile(rel: string, source: string, out: UiTokenViolation[]): void {
  const cleaned = stripCssCommentsPreservingOffsets(source);

  const fontDeclRe = /\bfont-size\s*:\s*([^;{}]+)/giu;
  let match = fontDeclRe.exec(cleaned);
  while (match !== null) {
    const value = (match[1] ?? "").trim();
    if (!isTokenFontSizeValue(value)) {
      const pos = lineColAt(source, match.index);
      out.push({
        file: rel,
        line: pos.line,
        column: pos.column,
        rule: "font-size",
        token: `font-size: ${value}`,
        fix: FONT_SIZE_FIX,
      });
    }
    match = fontDeclRe.exec(cleaned);
  }

  const radiusDeclRe = /\bborder(?:-[a-z]+)?-radius\s*:\s*([^;{}]+)/giu;
  match = radiusDeclRe.exec(cleaned);
  while (match !== null) {
    const value = (match[1] ?? "").trim();
    if (!isZeroOrTokenValue(value)) {
      const pos = lineColAt(source, match.index);
      out.push({
        file: rel,
        line: pos.line,
        column: pos.column,
        rule: "corner-radius",
        token: `${match[0].trim()}`,
        fix: CORNER_RADIUS_FIX,
      });
    }
    match = radiusDeclRe.exec(cleaned);
  }

  const colorRe = /(?:#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\([^)]*\))/giu;
  match = colorRe.exec(cleaned);
  while (match !== null) {
    const before = cleaned.slice(Math.max(0, match.index - 24), match.index);
    if (!before.includes("data:")) {
      const pos = lineColAt(source, match.index);
      out.push({
        file: rel,
        line: pos.line,
        column: pos.column,
        rule: "raw-color",
        token: match[0],
        fix: RAW_COLOR_FIX,
      });
    }
    match = colorRe.exec(cleaned);
  }
}

function scanHtmlFile(rel: string, source: string, out: UiTokenViolation[]): void {
  const classAttrRe = /\bclass\s*=\s*"([^"]*)"/gu;
  let match = classAttrRe.exec(source);
  while (match !== null) {
    const content = match[1] ?? "";
    const contentOffset = match.index + match[0].indexOf('"') + 1;
    scanClassText(rel, source, content, contentOffset, true, out);
    match = classAttrRe.exec(source);
  }
}

export function collectUiTokenViolations(root: string): UiTokenViolation[] {
  const files: string[] = [];
  const srcDir = join(root, RENDERER_SRC_REL);
  if (existsSync(srcDir)) collectFiles(srcDir, files);
  for (const htmlRel of RENDERER_HTML_FILES) {
    const htmlPath = join(root, htmlRel);
    if (existsSync(htmlPath)) files.push(htmlPath);
  }
  files.sort();

  const violations: UiTokenViolation[] = [];
  for (const file of files) {
    const rel = normalizedRel(root, file);
    const fileExt = ext(rel);
    if (TEST_FILE_RE.test(rel)) continue;
    const source = readFileSync(file, "utf8");
    if (TS_EXTS.has(fileExt)) {
      scanTsFile(rel, source, violations);
    } else if (fileExt === ".css") {
      scanCssFile(rel, source, violations);
    } else if (fileExt === ".html") {
      scanHtmlFile(rel, source, violations);
    }
  }
  return violations;
}

export function summarizeViolations(
  violations: readonly UiTokenViolation[],
): Record<UiTokenRuleId, Record<string, number>> {
  const counts = emptyBaseline();
  for (const violation of violations) {
    const bucket = counts[violation.rule];
    bucket[violation.file] = (bucket[violation.file] ?? 0) + 1;
  }
  const sorted = emptyBaseline();
  for (const rule of UI_TOKEN_RULES) {
    for (const file of Object.keys(counts[rule]).sort()) {
      sorted[rule][file] = counts[rule][file];
    }
  }
  return sorted;
}

export interface BaselineDiff {
  readonly exceeded: readonly {
    readonly rule: UiTokenRuleId;
    readonly file: string;
    readonly baseline: number;
    readonly current: number;
  }[];
  readonly shrunk: number;
}

export function compareUiTokenBaseline(
  current: UiTokenBaseline,
  baseline: UiTokenBaseline,
): BaselineDiff {
  const exceeded: {
    readonly rule: UiTokenRuleId;
    readonly file: string;
    readonly baseline: number;
    readonly current: number;
  }[] = [];
  let shrunk = 0;

  for (const rule of UI_TOKEN_RULES) {
    const currentBucket = current[rule];
    const baselineBucket = baseline[rule];
    const allFiles = new Set([...Object.keys(currentBucket), ...Object.keys(baselineBucket)]);
    for (const file of [...allFiles].sort()) {
      const cur = currentBucket[file] ?? 0;
      const base = baselineBucket[file] ?? 0;
      if (cur > base) {
        exceeded.push({ rule, file, baseline: base, current: cur });
      } else if (cur < base) {
        shrunk += base - cur;
      }
    }
  }

  return { exceeded, shrunk };
}

export function main(argv: readonly string[]): number {
  const update = argv.includes("--update-baseline");
  const root = nonFlagArgs(argv)[0] ?? ".";
  const baselinePath = join(root, BASELINE_REL);
  const violations = collectUiTokenViolations(root);
  const current = summarizeViolations(violations);
  const hasBaseline = existsSync(baselinePath);
  const baseline: UiTokenBaseline = hasBaseline
    ? BaselineSchema.parse(JSON.parse(readFileSync(baselinePath, "utf8")))
    : emptyBaseline();

  if (update && !hasBaseline) {
    mkdirSync(dirname(baselinePath), { recursive: true });
    writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
    console.log(
      `check-ui-tokens: created ${BASELINE_REL} with ${violations.length} grandfathered violation(s).`,
    );
    return 0;
  }

  const diff = compareUiTokenBaseline(current, baseline);
  if (diff.exceeded.length > 0) {
    console.error(
      `check-ui-tokens: ${diff.exceeded.length} file/rule group(s) exceed baseline (baseline may only shrink):`,
    );
    const exceededKeys = new Set(diff.exceeded.map((entry) => `${entry.rule}\0${entry.file}`));
    for (const entry of diff.exceeded) {
      console.error(
        `  [${entry.rule}] ${entry.file}: ${entry.current} violation(s) (baseline ${entry.baseline})`,
      );
    }
    for (const violation of violations) {
      if (!exceededKeys.has(`${violation.rule}\0${violation.file}`)) continue;
      console.error(
        `    ${violation.file}:${violation.line}:${violation.column}  [${violation.rule}] ${violation.token} — ${violation.fix}`,
      );
    }
    return 1;
  }

  if (update) {
    writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
    console.log(
      `check-ui-tokens: shrunk ${BASELINE_REL} by ${diff.shrunk} violation(s) (${violations.length} remaining).`,
    );
    return 0;
  }

  if (diff.shrunk > 0) {
    console.log(
      `check-ui-tokens: ${violations.length} grandfathered violation(s) remain (${diff.shrunk} removed; run with --update-baseline to shrink).`,
    );
    return 0;
  }

  console.log(`check-ui-tokens: clean (${violations.length} grandfathered violation(s), 0 new).`);
  return 0;
}

runGateCli(import.meta.url, main);
