import { posix } from "node:path";
import * as ts from "typescript";

const ADAPTER = "from-creation-draft.ts";
const ROOT = "index.ts";
const ROOTS = new Set([".", "./", "index", "index.js", "index.ts"]);

interface FoundImport {
  readonly specifier: string | null;
  readonly typeOnly: boolean;
}

function textOf(node: ts.Node | undefined): string | null {
  return node !== undefined && ts.isStringLiteralLike(node) ? node.text : null;
}

function importIn(node: ts.Node): FoundImport | null {
  if (ts.isImportDeclaration(node))
    return {
      specifier: textOf(node.moduleSpecifier),
      typeOnly: node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword,
    };
  if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined)
    return { specifier: textOf(node.moduleSpecifier), typeOnly: node.isTypeOnly };
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference))
    return { specifier: textOf(node.moduleReference.expression), typeOnly: node.isTypeOnly };
  if (ts.isImportTypeNode(node))
    return {
      specifier: ts.isLiteralTypeNode(node.argument) ? textOf(node.argument.literal) : null,
      typeOnly: true,
    };
  if (!ts.isCallExpression(node)) return null;
  const called = node.expression;
  const loads =
    called.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(called) && called.text === "require") ||
    (ts.isPropertyAccessExpression(called) && called.name.text === "createRequire");
  return loads ? { specifier: textOf(node.arguments.at(0)), typeOnly: false } : null;
}

function importsOf(source: string): FoundImport[] {
  const found: FoundImport[] = [];
  const visit = (node: ts.Node): void => {
    const each = importIn(node);
    if (each !== null) found.push(each);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("file.ts", source, ts.ScriptTarget.ESNext, true));
  return found;
}

function problemWith(file: string, { specifier, typeOnly }: FoundImport): string | null {
  if (specifier === null) return `${file} loads a module whose name is not written out`;
  const target = specifier.startsWith(".") ? posix.join(posix.dirname(file), specifier) : specifier;
  const outside = !specifier.startsWith(".") || target.startsWith("..");
  if (outside && !typeOnly) return `${file} runs code from ${specifier}`;
  if (outside && file !== ADAPTER) return `${file} reads types from ${specifier}`;
  if (typeOnly || file === ROOT) return null;
  if (ROOTS.has(target)) return `${file} runs the whole folder through its index`;
  return target.startsWith("thresholds/") && !file.startsWith("thresholds/")
    ? `${file} reads threshold values instead of taking them as a parameter`
    : null;
}

export function importProblems(file: string, source: string): string[] {
  return importsOf(source)
    .map((each) => problemWith(file, each))
    .filter((problem) => problem !== null);
}
