import { sanitizeUntrustedText } from "../agent/prompt-fence.js";

const UPDATED_STAMP_LINE = /^_updated: [^\n]*(?:\n|$)/u;
const LEADING_STAMPS = /^(?:\s*_updated: [^\n]*(?:\n|$))+/u;
const LIST_MARK = /^[-*•] /u;
const LIST_ITEM = /^\s*(?:[-*•+]|\d+[.)])\s/u;
const HEADING_MARKS = /^#+(?=\s)/u;
const LABEL = /[:：][*_]*$|^\*\*.+\*\*$/u;

const PLAIN_LEVEL = 8;
export const LIST_LEVEL = 9;
const ABOVE_ITS_OWN_LEVEL = 0.5;
const TAB = "    ";

interface RankedLine {
  readonly text: string;
  readonly row: number;
  readonly words: string;
  readonly level: number;
  readonly rank: number;
  readonly isHeadingOrLabel: boolean;
  readonly isParent: boolean;
}

export interface PlacedLine extends RankedLine {
  readonly parent: PlacedLine | undefined;
  readonly keys: readonly string[];
}

export function wordsOfLine(line: string): string {
  return line.normalize("NFC").trim().replace(/\s+/gu, " ").replace(LIST_MARK, "");
}

const shownWords = (line: string): string => wordsOfLine(sanitizeUntrustedText(line));

export function withoutStamp(body: string): string {
  return body.replace(UPDATED_STAMP_LINE, "");
}

export function withoutLeadingStamps(content: string): string {
  return content.replace(LEADING_STAMPS, "");
}

export function withStoredHeadings(content: string): string {
  return content.replace(/^## /gmu, "### ");
}

function rowsWithWords(body: string): { row: number; text: string }[] {
  const rows = body.split("\n");
  const firstRow = UPDATED_STAMP_LINE.test(body) ? 1 : 0;
  const starts = [...rows.keys()].filter(
    (row) => row >= firstRow && shownWords(rows[row] ?? "") !== "",
  );
  return starts.map((row, at) => ({ row, text: rows.slice(row, starts[at + 1]).join("\n") }));
}

function levelOf(text: string, words: string): number {
  const marks = HEADING_MARKS.exec(words)?.[0].length;
  if (marks !== undefined) return Math.min(marks, PLAIN_LEVEL - 1);
  const indent = /^\s*/u.exec(text)?.[0].replaceAll("\t", TAB).length ?? 0;
  return indent > 0 || LIST_ITEM.test(text) ? LIST_LEVEL + indent : PLAIN_LEVEL;
}

function rankedLines(body: string, leftOut?: string): RankedLine[] {
  const lines: RankedLine[] = [];
  let nextRank = 0;
  for (const { row, text } of rowsWithWords(body).reverse()) {
    const words = shownWords(text);
    if (words === leftOut) continue;
    const level = levelOf(text, words);
    const isHeadingOrLabel = level < PLAIN_LEVEL || LABEL.test(words);
    const hasDeeperLines = nextRank > level;
    const rank = isHeadingOrLabel && !hasDeeperLines ? level - ABOVE_ITS_OWN_LEVEL : level;
    lines.push({ text, row, words, level, rank, isHeadingOrLabel, isParent: nextRank > rank });
    nextRank = rank;
  }
  return lines.reverse();
}

function indexesOfParents(lines: readonly RankedLine[]): number[] {
  const open: number[] = [];
  const rankAt = (at: number | undefined): number => lines[at ?? -1]?.rank ?? 0;
  return lines.map(({ rank }, at) => {
    while (open.length > 0 && rankAt(open.at(-1)) >= rank) open.pop();
    const parent = open.at(-1) ?? -1;
    open.push(at);
    return parent;
  });
}

function keysOf(lines: readonly RankedLine[]): string[] {
  const parents = indexesOfParents(lines);
  const keys: string[] = [];
  for (const [at, { words, level, rank, isParent }] of lines.entries()) {
    const holdsItsOwnLevel = isParent && rank < level;
    const kind = holdsItsOwnLevel ? `\t${level >= LIST_LEVEL ? "list" : "text"}` : "";
    keys.push(`${keys[parents[at] ?? -1] ?? ""}\n${words}${kind}`);
  }
  return keys;
}

function placedLines(
  ranked: readonly RankedLine[],
  otherForms: readonly (readonly RankedLine[])[] = [],
): PlacedLine[] {
  const forms = [ranked, ...otherForms]
    .filter(({ length }) => length === ranked.length)
    .map(keysOf);
  const parents = indexesOfParents(ranked);
  const lines: PlacedLine[] = [];
  for (const [at, line] of ranked.entries()) {
    const keys = [...new Set(forms.map((form) => form[at] ?? ""))];
    lines.push({ ...line, parent: lines[parents[at] ?? -1], keys });
  }
  return lines;
}

export function linesIn(body: string, ...otherForms: readonly string[]): PlacedLine[] {
  return placedLines(
    rankedLines(body),
    otherForms.map((form) => rankedLines(form)),
  );
}

export function linesWithout(leftOut: string, body: string): PlacedLine[] {
  return placedLines(rankedLines(body, leftOut));
}

export function keepsEveryLineInPlace(
  stored: readonly PlacedLine[],
  sent: readonly PlacedLine[],
): boolean {
  let next = 0;
  for (const { keys } of sent) {
    if (stored[next]?.keys.some((key) => keys.includes(key))) next += 1;
  }
  return next === stored.length;
}
