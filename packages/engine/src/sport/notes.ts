import { linesIn, LIST_LEVEL, type PlacedLine } from "./lines-in-place.js";

const NO_WORDS = /^[^\p{L}]*$/u;
const END_OF_A_SENTENCE = /[.!?…。！？]$/u;
const MAX_NAMES_WITHOUT_A_LABEL = 2;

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

export function restOfNote(note: Note, row: number): Note {
  const { lines } = note;
  if (!lines.every(isListLine)) return note;
  const items = lines.filter((line) => line.level === LIST_LEVEL && line.row <= row);
  const start = items.at(-1);
  return start === undefined ? note : { ...note, lines: lines.slice(lines.indexOf(start)) };
}
