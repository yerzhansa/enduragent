import * as ts from "typescript";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { TS_EXTS, collectFiles, ext, runGateCli } from "./lint-fs.js";

const RENDERER_SRC = "apps/desktop-renderer/src";
const MAIN_SRC = "apps/desktop/src";
const CONTROL_IDS_DIR = `${RENDERER_SRC}/usage-events/control-ids`;
const ID_ATTRIBUTE = "data-usage";
const ID_PROP = "usage";
const NOT_A_CONTROL_ATTRIBUTE = "data-usage-none";
const MAX_ID_LENGTH = 64;
const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){1,4}$/u;

const CONTROL_TAGS: ReadonlySet<string> = new Set(["button", "a", "summary", "select"]);
const CONTROL_INPUT_TYPES: ReadonlySet<string> = new Set([
  "checkbox",
  "radio",
  "file",
  "button",
  "submit",
  "range",
]);
const CONTROL_COMPONENTS: ReadonlySet<string> = new Set([
  "Button",
  "KeepFocusButton",
  "SelectTrigger",
  "Switch",
  "Checkbox",
]);
const CONTROL_HANDLERS: ReadonlySet<string> = new Set(["onClick", "onCheckedChange"]);

export type UsageControlProblem =
  | "missing-id"
  | "unknown-id"
  | "malformed-id"
  | "duplicate-id"
  | "unused-id"
  | "missing-reason";

export interface UsageControlFinding {
  readonly problem: UsageControlProblem;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

const posix = (path: string): string => path.split(sep).join("/");

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
}

function sourceFiles(root: string, directory: string): string[] {
  const files: string[] = [];
  if (existsSync(join(root, directory))) collectFiles(join(root, directory), files);
  return files.filter((file) => TS_EXTS.has(ext(file)) && !/\.test\.tsx?$/u.test(file));
}

function stringLiterals(node: ts.Node): ts.StringLiteralLike[] {
  const found: ts.StringLiteralLike[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isStringLiteralLike(child)) found.push(child);
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

export function readControlIds(root: string): {
  readonly ids: ReadonlySet<string>;
  readonly findings: UsageControlFinding[];
} {
  const ids = new Set<string>();
  const findings: UsageControlFinding[] = [];
  for (const file of sourceFiles(root, CONTROL_IDS_DIR)) {
    const source = parse(file);
    const path = posix(relative(root, file));
    for (const literal of stringLiterals(source)) {
      if (ts.isImportDeclaration(literal.parent)) continue;
      const id = literal.text;
      const at = { file: path, line: lineOf(source, literal), detail: id };
      if (id.length > MAX_ID_LENGTH || !ID_PATTERN.test(id)) {
        findings.push({ problem: "malformed-id", ...at });
      } else if (ids.has(id)) {
        findings.push({ problem: "duplicate-id", ...at });
      }
      ids.add(id);
    }
  }
  return { ids, findings };
}

type JsxTag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

function attribute(tag: JsxTag, name: string): ts.JsxAttribute | undefined {
  return tag.attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name,
  );
}

function literalValue(attr: ts.JsxAttribute | undefined): string | undefined {
  const value = attr?.initializer;
  if (value === undefined) return undefined;
  if (ts.isStringLiteral(value)) return value.text;
  if (
    ts.isJsxExpression(value) &&
    value.expression !== undefined &&
    ts.isStringLiteralLike(value.expression)
  ) {
    return value.expression.text;
  }
  return undefined;
}

function isControl(tag: JsxTag, name: string): boolean {
  if (CONTROL_TAGS.has(name) || CONTROL_COMPONENTS.has(name.split(".").at(-1) ?? name)) return true;
  if (name === "input") return CONTROL_INPUT_TYPES.has(literalValue(attribute(tag, "type")) ?? "");
  return tag.attributes.properties.some(
    (property) => ts.isJsxAttribute(property) && CONTROL_HANDLERS.has(property.name.getText()),
  );
}

function controlFindings(
  root: string,
  file: string,
  ids: ReadonlySet<string>,
  used: Set<string>,
): UsageControlFinding[] {
  const findings: UsageControlFinding[] = [];
  const source = parse(file);
  const path = posix(relative(root, file));
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(source);
      const at = { file: path, line: lineOf(source, node) };
      const id = attribute(node, ID_ATTRIBUTE) ?? attribute(node, ID_PROP);
      for (const literal of id === undefined ? [] : stringLiterals(id)) {
        used.add(literal.text);
        if (!ids.has(literal.text)) {
          findings.push({ problem: "unknown-id", ...at, detail: literal.text });
        }
      }
      const optOut = attribute(node, NOT_A_CONTROL_ATTRIBUTE);
      if (optOut !== undefined && (literalValue(optOut)?.trim() ?? "") === "") {
        findings.push({ problem: "missing-reason", ...at, detail: `<${name}>` });
      }
      const forwards = node.attributes.properties.some(ts.isJsxSpreadAttribute);
      if (id === undefined && optOut === undefined && !forwards && isControl(node, name)) {
        findings.push({ problem: "missing-id", ...at, detail: `<${name}>` });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

function idsNamedOutsideJsx(root: string, used: Set<string>, ids: ReadonlySet<string>): void {
  const files = [...sourceFiles(root, RENDERER_SRC), ...sourceFiles(root, MAIN_SRC)];
  for (const file of files) {
    if (posix(relative(root, file)).startsWith(`${CONTROL_IDS_DIR}/`)) continue;
    for (const literal of stringLiterals(parse(file))) {
      if (ids.has(literal.text)) used.add(literal.text);
    }
  }
}

export function findUsageControlProblems(root: string, area?: string): UsageControlFinding[] {
  const catalog = readControlIds(root);
  const used = new Set<string>();
  const scanned = sourceFiles(root, area ?? RENDERER_SRC).filter((file) => ext(file) === ".tsx");
  const findings = [
    ...catalog.findings,
    ...scanned.flatMap((file) => controlFindings(root, file, catalog.ids, used)),
  ];
  if (area !== undefined) return findings;
  idsNamedOutsideJsx(root, used, catalog.ids);
  for (const id of catalog.ids) {
    if (!used.has(id)) {
      findings.push({ problem: "unused-id", file: CONTROL_IDS_DIR, line: 0, detail: id });
    }
  }
  return findings;
}

const ADVICE: Readonly<Record<UsageControlProblem, string>> = {
  "missing-id": `add ${ID_ATTRIBUTE}="<area>.<name>" (or ${NOT_A_CONTROL_ATTRIBUTE}="<why this is not a control>")`,
  "unknown-id": `add the id to a list in ${CONTROL_IDS_DIR}`,
  "malformed-id":
    "use lowercase words joined by dots, at most 64 characters, such as calendar.week.next",
  "duplicate-id": "each id may be listed once",
  "unused-id": "no control uses this id: remove it from the list",
  "missing-reason": `${NOT_A_CONTROL_ATTRIBUTE} needs a short reason`,
};

export function main(argv: readonly string[]): number {
  const areaFlag = argv.indexOf("--area");
  const area = areaFlag === -1 ? undefined : argv[areaFlag + 1];
  const root = ".";
  if (!existsSync(join(root, RENDERER_SRC))) {
    console.error(`check-usage-controls: missing ${RENDERER_SRC}`);
    return 1;
  }
  const findings = findUsageControlProblems(root, area);
  if (findings.length === 0) {
    console.log("check-usage-controls: every control has a usage id from the list.");
    return 0;
  }
  console.error(`check-usage-controls: ${findings.length} problem(s):`);
  for (const finding of findings) {
    const where = finding.line === 0 ? finding.file : `${finding.file}:${finding.line}`;
    console.error(`  ${where}  ${finding.problem} ${finding.detail}: ${ADVICE[finding.problem]}`);
  }
  return 1;
}

runGateCli(import.meta.url, main);
