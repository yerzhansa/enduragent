import { linesIn, LIST_LEVEL, type PlacedLine } from "./lines-in-place.js";

const NO_WORDS = /^[^\p{L}]*$/u;
const END_OF_A_SENTENCE = /[.!?…。！？]$/u;
const MAX_NAMES_WITHOUT_A_LABEL = 2;
const MAX_CHARS_KEPT_ABOVE_A_CUT = 300;

export interface Note {
  readonly label: PlacedLine | undefined;
  readonly names: readonly PlacedLine[];
  readonly lines: readonly PlacedLine[];
}

const isListLine = ({ level, words }: PlacedLine): boolean =>
  level > LIST_LEVEL || (level === LIST_LEVEL && !NO_WORDS.test(words));

const isFlatItem = (line: PlacedLine): boolean =>
  line.level === LIST_LEVEL && isListLine(line) && !line.isParent;

export const isFlatList = ({ lines }: Note): boolean => lines.length > 0 && lines.every(isFlatItem);

export const isLabel = ({ lines }: Note): boolean => lines[0]?.isHeadingOrLabel === true;

export const isList = (note: Note): boolean => !isLabel(note) && note.lines.every(isListLine);

const endsItsNote = (line: PlacedLine | undefined): boolean =>
  line === undefined || line.isHeadingOrLabel || line.text.includes("\n");

function namesTheNextLine(line: PlacedLine, before: PlacedLine | undefined): boolean {
  if (line.isHeadingOrLabel) return !line.isParent;
  if (line.level >= LIST_LEVEL) return !isListLine(line);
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
      above.parent === lines[place]?.parent &&
      namesTheNextLine(above, lines[place - 2]);
    const name = isNamed && !isFull ? above : lines[place]?.parent;
    if (name !== undefined) names.unshift(name);
    place = name === undefined ? -1 : lines.indexOf(name);
  }
  return names;
}

export function notesIn(text: string): Note[] {
  const lines = linesIn(text);
  const starts = [...lines.keys()].filter(
    (at) => lines[at]?.isHeadingOrLabel === true || endsItsNote(lines[at - 1]),
  );
  let label: PlacedLine | undefined;
  return starts.map((start, index) => {
    const note = {
      label,
      names: namesAbove(lines, start),
      lines: lines.slice(start, starts[index + 1]),
    };
    if (isLabel(note)) label = lines[start];
    return note;
  });
}

export function withWholeLists(notes: readonly Note[]): Note[] {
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
  const parent = line?.parent;
  if (parent === undefined || !lines.includes(parent)) return [];
  const names = namesAbove(lines, lines.indexOf(parent));
  return [...names.filter((name) => lines.includes(name)), parent];
}

export function restOfNote(note: Note, row: number): Note {
  const { names, lines } = note;
  const above = lines.filter((line) => line.row <= row);
  if (isList(note)) {
    const item = above.filter(({ level }) => level === LIST_LEVEL).at(-1);
    return item === undefined ? note : { ...note, lines: lines.slice(lines.indexOf(item)) };
  }
  const start = startAFewLinesAbove(lines, above.length - 1);
  const inside = parentsInside(lines, lines[start]);
  return { ...note, names: [...names, ...inside], lines: lines.slice(start) };
}
