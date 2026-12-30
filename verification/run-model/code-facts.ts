// Reads the flags and fingerprints of a model from the live code.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BlockStart, Covered, FlagMap, ModelOptions, Source } from "./options.ts";
import { Stop } from "./stop.ts";

/** Visits each character outside strings and comments until `visit` says stop. */
function scanCode(text: string, from: number, visit: (ch: string) => boolean): number {
  let quote: string | undefined;
  for (let i = from; i < text.length; i += 1) {
    const ch = text.charAt(i);
    const next = text.charAt(i + 1);
    if (quote !== undefined) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      if (end === -1) return -1;
      i = end;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (visit(ch)) return i;
  }
  return -1;
}

function matchClose(text: string, open: number, opener: string, closer: string): number {
  let depth = 0;
  return scanCode(text, open, (ch) => {
    if (ch === opener) depth += 1;
    else if (ch === closer) {
      depth -= 1;
      if (depth === 0) return true;
    }
    return false;
  });
}

function firstFreeBrace(text: string, from: number): number {
  let parens = 0;
  return scanCode(text, from, (ch) => {
    if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    return ch === "{" && parens === 0;
  });
}

function nthIndex(text: string, needle: string, nth: number): number {
  let at = -1;
  for (let count = 0; count < nth; count += 1) {
    at = text.indexOf(needle, at + 1);
    if (at === -1) return -1;
  }
  return at;
}

export const firstLine = (needle: string): string => needle.split("\n", 1).join("");

const anchorLost = (file: string, needle: string): Stop =>
  new Stop(
    3,
    `STALE: ${file}: cannot find ${JSON.stringify(firstLine(needle))}. The code moved; re-read it, then update scripts/facts.ts.`,
  );

export function createSource(repoRoot: string, blockStart: BlockStart): Source {
  const files = new Map<string, string>();
  const read = (file: string): string => {
    const known = files.get(file);
    if (known !== undefined) return known;
    const path = join(repoRoot, file);
    if (!existsSync(path)) throw anchorLost(file, "(file)");
    const text = readFileSync(path, "utf8");
    files.set(file, text);
    return text;
  };
  const cut = (
    file: string,
    needle: string,
    nth: number,
    endOf: (text: string, at: number) => number,
  ): string => {
    const text = read(file);
    const at = nthIndex(text, needle, nth);
    const end = at === -1 ? -1 : endOf(text, at);
    if (end === -1) throw anchorLost(file, needle);
    return text.slice(at, end + 1);
  };
  return {
    read,
    block: (file, needle, nth = 1) =>
      cut(file, needle, nth, (text, at) => {
        const open =
          blockStart === "needle-brace" && needle.endsWith("{")
            ? at + needle.length - 1
            : firstFreeBrace(text, at);
        return open === -1 ? -1 : matchClose(text, open, "{", "}");
      }),
    call: (file, needle) =>
      cut(file, needle, 1, (text, at) => {
        const open = text.indexOf("(", at);
        return open === -1 ? -1 : matchClose(text, open, "(", ")");
      }),
    statement: (file, needle) =>
      cut(file, needle, 1, (text, at) => {
        let depth = 0;
        return scanCode(text, at, (ch) => {
          if (ch === "(" || ch === "{" || ch === "[") depth += 1;
          if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
          return (ch === ";" || ch === ",") && depth <= 0;
        });
      }),
    code: (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1"),
  };
}

function fingerprint(source: Source, entry: Covered): string {
  const text =
    entry.kind === "block"
      ? source.block(entry.file, entry.needle, entry.nth)
      : source[entry.kind](entry.file, entry.needle);
  return createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 12);
}

export const coverageKey = (entry: Covered): string =>
  `${entry.file} :: ${entry.needle}${entry.nth === undefined ? "" : ` #${entry.nth}`}`;

export interface CodeFacts {
  readonly flags: ReadonlyMap<string, FlagMap>;
  readonly fingerprints: Readonly<Record<string, string>>;
}

export function readCodeFacts(
  source: Source,
  { models, covered }: Pick<ModelOptions, "models" | "covered">,
): CodeFacts {
  const flags = new Map(
    models.map((model) => [
      model.name,
      Object.fromEntries(model.flags.map((flag) => [flag.name, flag.read(source)])),
    ]),
  );
  const fingerprints = Object.fromEntries(
    covered.map((entry) => [coverageKey(entry), fingerprint(source, entry)]),
  );
  return { flags, fingerprints };
}
