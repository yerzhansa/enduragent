import { linesIn, LIST_LEVEL, type PlacedLine } from "./lines-in-place.js";
import { GAP_LINE, gapLineAbove } from "./memory-parts.js";

const NO_WORDS = /^[^\p{L}]*$/u;
const END_OF_A_SENTENCE = /[.!?…。！？]$/u;
const MAX_NAMES_WITHOUT_A_LABEL = 2;
const MAX_CHARS_KEPT_ABOVE_A_CUT = 300;

interface Note {
  readonly names: readonly PlacedLine[];
  readonly lines: readonly PlacedLine[];
}

const isGapLine = ({ words }: PlacedLine): boolean => words === GAP_LINE;

function parentOf(line: PlacedLine | undefined): PlacedLine | undefined {
  const parent = line?.parent;
  return parent !== undefined && isGapLine(parent) ? parentOf(parent) : parent;
}

const isListLine = ({ level, words }: PlacedLine): boolean =>
  level > LIST_LEVEL || (level === LIST_LEVEL && !NO_WORDS.test(words));

const isList = ({ lines }: Note): boolean =>
  lines[0]?.isHeadingOrLabel !== true && lines.every(isListLine);

const endsItsNote = (line: PlacedLine | undefined): boolean =>
  line === undefined || line.isHeadingOrLabel || line.text.includes("\n");

function namesTheNextLine(line: PlacedLine, before: PlacedLine | undefined): boolean {
  if (line.isHeadingOrLabel) return !line.isParent;
  if (line.level >= LIST_LEVEL) {
    const isBelowPlainText = before !== undefined && !isListLine(before);
    return !isListLine(line) || (isBelowPlainText && line.text.includes("\n"));
  }
  return endsItsNote(before) && !END_OF_A_SENTENCE.test(line.words);
}

function namesAbove(lines: readonly PlacedLine[], at: number): PlacedLine[] {
  const names: PlacedLine[] = [];
  let place = at;
  while (place >= 0) {
    const above = lines[place - 1];
    const isFull = names.filter((name) => !name.isParent).length >= MAX_NAMES_WITHOUT_A_LABEL;
    const isNamed =
      above !== undefined &&
      parentOf(above) === parentOf(lines[place]) &&
      namesTheNextLine(above, lines[place - 2]);
    const name = isNamed && !isFull ? above : parentOf(lines[place]);
    if (name !== undefined) names.unshift(name);
    place = name === undefined ? -1 : lines.indexOf(name);
  }
  return names;
}

function notesIn(lines: readonly PlacedLine[]): Note[] {
  const starts = [...lines.keys()].filter(
    (at) => lines[at]?.isHeadingOrLabel === true || endsItsNote(lines[at - 1]),
  );
  return starts.map((start, index) => ({
    names: namesAbove(lines, start),
    lines: lines.slice(start, starts[index + 1]),
  }));
}

function withWholeLists(notes: readonly Note[]): Note[] {
  const pieces: [Note, ...Note[]][] = [];
  for (const note of notes) {
    const piece = pieces.at(-1);
    if (piece !== undefined && isList(piece[0]) && isList(note)) piece.push(note);
    else pieces.push([note]);
  }
  return pieces.map((piece) => ({ ...piece[0], lines: piece.flatMap(({ lines }) => lines) }));
}

function startAFewLinesAbove(lines: readonly PlacedLine[], cut: number): number {
  let start = cut;
  let chars = 0;
  while (start > 0) {
    chars += (lines[start - 1]?.text.length ?? 0) + 1;
    if (chars > MAX_CHARS_KEPT_ABOVE_A_CUT) break;
    start -= 1;
  }
  return start;
}

function parentsInside(lines: readonly PlacedLine[], line: PlacedLine | undefined): PlacedLine[] {
  const parent = parentOf(line);
  if (parent === undefined || !lines.includes(parent)) return [];
  const names = namesAbove(lines, lines.indexOf(parent));
  return [...names.filter((name) => lines.includes(name)), parent];
}

const rowBelow = ({ row, text }: PlacedLine): number => row + text.split("\n").length;

function needsAGapLine(
  above: PlacedLine | undefined,
  line: PlacedLine,
  stored: readonly PlacedLine[],
): boolean {
  if (above === undefined || rowBelow(above) === line.row) return false;
  if (!line.isHeadingOrLabel) return true;
  const canNameTheLine = (other: PlacedLine): boolean =>
    !other.isHeadingOrLabel && (other.level <= line.level || parentOf(other) === parentOf(line));
  return stored.some(
    (other) => other.row > above.row && other.row < line.row && canNameTheLine(other),
  );
}

export interface RestOfTheNotes {
  readonly linesAbove: readonly string[];
  readonly firstRow: number;
}

export function restOfTheNotes(text: string, cutRow: number): RestOfTheNotes {
  const stored = linesIn(text);
  const notes = withWholeLists(notesIn(stored.filter((line) => !isGapLine(line))));
  const note = notes.filter(({ lines }) => (lines[0]?.row ?? 0) <= cutRow).at(-1);
  if (note === undefined) return { linesAbove: [], firstRow: 0 };
  const cut = note.lines.filter(({ row }) => row <= cutRow).length - 1;
  const start = startAFewLinesAbove(note.lines, cut);
  const first = note.lines.slice(start, start + 1);
  const written = [...note.names, ...parentsInside(note.lines, first[0]), ...first];
  const texts = written.flatMap((line, at) =>
    needsAGapLine(written[at - 1], line, stored)
      ? [gapLineAbove(line.text), line.text]
      : [line.text],
  );
  return { linesAbove: texts.slice(0, -1), firstRow: first[0]?.row ?? 0 };
}
