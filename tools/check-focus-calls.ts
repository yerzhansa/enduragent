import * as ts from "typescript";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { TS_EXTS, collectFiles, ext, nonFlagArgs, runGateCli } from "./lint-fs.js";

const RENDERER_SRC = "apps/desktop-renderer/src";
const FOCUS_OWNER = "apps/desktop-renderer/src/ui/focus-landing.ts";
const ALLOWLIST = "tools/focus-calls-allowlist.txt";

export interface DirectFocusCall {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

const posix = (path: string): string => path.split(sep).join("/");

export function findDirectFocusCalls(root: string, files: readonly string[]): DirectFocusCall[] {
  const calls: DirectFocusCall[] = [];
  for (const file of files) {
    const path = posix(relative(root, file));
    if (path === FOCUS_OWNER || /\.test\.tsx?$/u.test(path)) continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.ESNext,
      true,
    );
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        (ts.isPropertyAccessExpression(node.expression) ||
          ts.isPropertyAccessChain(node.expression)) &&
        node.expression.name.text === "focus"
      ) {
        const at = source.getLineAndCharacterOfPosition(node.expression.name.getStart(source));
        calls.push({ file: path, line: at.line + 1, column: at.character + 1 });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return calls;
}

export function readAllowlist(root: string): ReadonlySet<string> {
  const path = join(root, ALLOWLIST);
  if (!existsSync(path)) return new Set();
  return new Set(
    readFileSync(path, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== ""),
  );
}

export function disallowedFocusCalls(root: string): DirectFocusCall[] {
  const files: string[] = [];
  collectFiles(join(root, RENDERER_SRC), files);
  const allowed = readAllowlist(root);
  return findDirectFocusCalls(
    root,
    files.filter((file) => TS_EXTS.has(ext(file))),
  ).filter((call) => !allowed.has(call.file));
}

export function main(argv: readonly string[]): number {
  const root = nonFlagArgs(argv)[0] ?? ".";
  if (!existsSync(join(root, RENDERER_SRC))) {
    console.error(`check-focus-calls: missing ${RENDERER_SRC}`);
    return 1;
  }
  const calls = disallowedFocusCalls(root);
  if (calls.length === 0) {
    console.log("check-focus-calls: every renderer focus move goes through ui/focus-landing.ts.");
    return 0;
  }
  console.error(
    `check-focus-calls: ${calls.length} direct .focus() call(s) skip the shared focus check:`,
  );
  for (const call of calls) {
    console.error(
      `  ${call.file}:${call.line}:${call.column}  use moveFocus (late move) or landFocus (the athlete's own key or click) from ui/focus-landing.ts`,
    );
  }
  return 1;
}

runGateCli(import.meta.url, main);
