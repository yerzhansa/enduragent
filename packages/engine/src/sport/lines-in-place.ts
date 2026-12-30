import { sanitizeUntrustedText } from "../agent/prompt-fence.js";

const UPDATED_STAMP_LINE = /^_updated: [^\n]*(?:\n|$)/u;
const LIST_MARK = /^[-*•] /u;
const LIST_ITEM = /^\s*(?:[-*•+]|\d+[.)])\s/u;
const HEADING_MARKS = /^#+(?=\s)/u;
const LABEL = /[:：][*_]*$|^\*\*.+\*\*$/u;

const PLAIN_LEVEL = 8;
const LIST_LEVEL = 9;
const ABOVE_ITS_OWN_LEVEL = 0.5;
const TAB = "    ";

interface RankedLine {
  readonly text: string;
  readonly words: string;
  readonly level: number;
  readonly rank: number;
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

export function withStoredHeadings(content: string): string {
  return content.replace(/^## /gmu, "### ");
}

function textsIn(body: string): string[] {
  const texts: string[] = [];
  for (const line of withoutStamp(body).split("\n")) {
    if (shownWords(line) !== "") texts.push(line);
    else if (texts.length > 0) texts.push(`${texts.pop()}\n${line}`);
  }
  return texts;
}

function levelOf(text: string, words: string): number {
  const marks = HEADING_MARKS.exec(words)?.[0].length;
  if (marks !== undefined) return Math.min(marks, PLAIN_LEVEL - 1);
  const indent = /^\s*/u.exec(text)?.[0].replaceAll("\t", TAB).length ?? 0;
  return indent > 0 || LIST_ITEM.test(text) ? LIST_LEVEL + indent : PLAIN_LEVEL;
}

function rankedLines(body: string): RankedLine[] {
  const lines: RankedLine[] = [];
  let nextRank = 0;
  for (const text of textsIn(body).reverse()) {
    const words = shownWords(text);
    const level = levelOf(text, words);
    const isHeadingOrLabel = level < PLAIN_LEVEL || LABEL.test(words);
    const hasDeeperLines = nextRank > level;
    const rank = isHeadingOrLabel && !hasDeeperLines ? level - ABOVE_ITS_OWN_LEVEL : level;
    lines.push({ text, words, level, rank, isParent: nextRank > rank });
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

export function linesIn(body: string, ...otherForms: readonly string[]): PlacedLine[] {
  const ranked = rankedLines(body);
  const forms = [ranked, ...otherForms.map(rankedLines)]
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

export function textOf(lines: readonly PlacedLine[]): string {
  return lines.map(({ text }) => text).join("\n");
}

function twinFinder(
  lines: readonly PlacedLine[],
  mayShareTwin: (line: PlacedLine) => boolean,
): (line: PlacedLine) => PlacedLine | undefined {
  const byKey = new Map<string, PlacedLine[]>();
  for (const line of lines) {
    for (const key of line.keys) {
      const twins = byKey.get(key);
      if (twins === undefined) byKey.set(key, [line]);
      else twins.push(line);
    }
  }
  const taken = new Set<PlacedLine>();
  return (line) => {
    const twins = line.keys.flatMap((key) => byKey.get(key) ?? []);
    const free = twins.find((other) => !taken.has(other));
    const twin = free ?? (mayShareTwin(line) ? twins[0] : undefined);
    if (twin !== undefined) taken.add(twin);
    return twin;
  };
}

export function linesWithoutTwin(
  lines: readonly PlacedLine[],
  others: readonly PlacedLine[],
): PlacedLine[] {
  const twinOf = twinFinder(others, () => false);
  return lines.filter((line) => twinOf(line) === undefined);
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

function movedUnder(line: PlacedLine, parent: PlacedLine | undefined): PlacedLine {
  if (parent === undefined || parent.level < LIST_LEVEL) return line;
  const wasUnder = line.parent?.level ?? 0;
  const shift = parent.level - (wasUnder < LIST_LEVEL ? LIST_LEVEL - 2 : wasUnder);
  if (shift === 0) return line;
  const indent = " ".repeat(line.level + shift - LIST_LEVEL);
  return {
    ...line,
    text: `${indent}${line.text.trimStart()}`,
    level: line.level + shift,
    rank: line.rank + shift,
  };
}

export interface MergedLines {
  readonly lines: readonly PlacedLine[];
  readonly added: ReadonlySet<PlacedLine>;
  readonly known: readonly PlacedLine[];
}

export function withLinesUnderTheirParents(
  base: readonly PlacedLine[],
  lines: readonly PlacedLine[],
  isWanted: (line: PlacedLine) => boolean = () => true,
): MergedLines {
  const result = [...base];
  const added = new Set<PlacedLine>();
  const known: PlacedLine[] = [];
  const placeOf = new Map<PlacedLine, PlacedLine>();
  const twinOf = twinFinder(base, ({ isParent }) => isParent);

  function add(line: PlacedLine): PlacedLine {
    const parent = line.parent && (placeOf.get(line.parent) ?? add(line.parent));
    const placed = movedUnder(line, parent);
    const start = parent === undefined ? 0 : result.indexOf(parent) + 1;
    const end = result.findIndex(({ rank }, at) => at >= start && rank < placed.rank);
    result.splice(end < 0 ? result.length : end, 0, placed);
    added.add(placed);
    placeOf.set(line, placed);
    return placed;
  }

  for (const line of lines) {
    const twin = twinOf(line);
    if (twin === undefined) {
      if (isWanted(line)) add(line);
      continue;
    }
    placeOf.set(line, twin);
    known.push(line);
  }
  return { lines: result, added, known };
}
