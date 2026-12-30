import {
  withoutLeadingStamps,
  withoutStamp,
  withStoredHeadings,
  type PlacedLine,
} from "./lines-in-place.js";
import { isFlatList, isLabel, isList, notesIn, withWholeLists, type Note } from "./notes.js";

const EARLIER_NOTES = "### Earlier notes";
const PART_START = /(?=^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)[^\S\n]*$)/mu;
const MARKER_LINE = /^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)[^\S\n]*(?:\n|$)/u;
const MARKERS_AT_THE_END = /(?:(?:^|\n)### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)\s*)+$/u;
const DAY = /\d{4}-\d{2}-\d{2}/gu;
const SHORT_TEXT_MAX_CHARS = 1_000;
const NOTES_BELOW_A_NEW_ONE = 2;

export const DATE_NOT_KNOWN = "(date not known)";

export const WHICH_NOTE_COUNTS = `When two stored notes contradict each other, the one with the later date is right, wherever it stands: take the date inside the note, or else the nearest "### Added YYYY-MM-DD" line above it. Notes below "### Earlier notes" and notes without any date are older than dated ones, and with equal dates or no dates the upper note is newer. A note marked "${DATE_NOT_KNOWN}" is the copy of an old one: it is older than every note without that mark, also below an "### Added" line. "_updated:" is only the day of the last save and says nothing about the age of a note.`;

export const HOW_TO_COPY_A_NOTE = `When you write a stored note again and this conversation did not confirm it, never give it today's date. A note without its own date below an "### Added YYYY-MM-DD" line gets that date. A note with no date at all gets "${DATE_NOT_KNOWN}" at its end; a note that has this mark keeps it, also below an "### Added" line, until the athlete confirms the fact. A fact that the athlete states or confirms now gets today's date and never the mark, also when an equal old note is stored.`;

export const SEND_ONLY_WHAT_IS_NEW =
  "send only what is new or changed, and do not copy or re-word stored notes";

export const addedOn = (day: string): string => `### Added ${day}`;

const lastDayIn = (text: string): string | undefined => text.match(DAY)?.at(-1);

export function markerOf(part: string): string | undefined {
  return MARKER_LINE.exec(part)?.[0].trimEnd();
}

export function asOldPart(text: string, marker = EARLIER_NOTES): string {
  return markerOf(text.trimStart()) === undefined ? `${marker}\n${text}` : text;
}

export function above(content: string, oldPart: string, day?: string): string {
  const own = withoutLeadingStamps(withStoredHeadings(content)).replace(MARKERS_AT_THE_END, "");
  if (own.trim() === "") return oldPart;
  const text = day === undefined ? own : asOldPart(own, addedOn(day));
  return `${text.trimEnd()}\n${oldPart}`;
}

const isSentence = (note: Note): boolean => !isLabel(note) && !isFlatList(note);

const rowOf = ({ words, level }: PlacedLine): string => `${String(level)} ${words}\n`;

const rowsOf = (lines: readonly PlacedLine[]): string => `\n${lines.map(rowOf).join("")}`;

interface Text {
  readonly place: string;
  readonly rows: string;
  readonly ownDays: readonly (string | undefined)[];
}

function textOf(note: Note): Text {
  const { label, names, lines } = note;
  const isOutsideItsLabel = label !== undefined && !isLabel(note) && !names.includes(label);
  const above = rowsOf(isOutsideItsLabel ? [label, ...names] : names);
  const rows = rowsOf(lines);
  const facts = isFlatList(note) ? lines.map(rowOf) : [rows];
  return {
    place: `${above}${isList(note) ? "- " : rows}`,
    rows,
    ownDays: facts.map((fact) => lastDayIn(fact) ?? lastDayIn(above)),
  };
}

interface Age {
  readonly part: number;
  readonly day: string;
}

const countsMore = (one: Age, other: Age): boolean =>
  one.day === other.day ? one.part < other.part : one.day > other.day;

interface StoredText extends Text, Age {}

type StoredTexts = ReadonlyMap<string, readonly StoredText[]>;

interface SentNote extends Text {
  readonly note: Note;
  readonly isNew: boolean;
}

const partsOf = (body: string): { day: string; notes: Note[] }[] =>
  body.split(PART_START).map((part) => ({
    day: lastDayIn(markerOf(part) ?? "") ?? "",
    notes: withWholeLists(notesIn(part.replace(MARKER_LINE, ""))),
  }));

function storedTexts(body: string): StoredTexts {
  const texts = new Map<string, StoredText[]>();
  for (const [part, { day, notes }] of partsOf(body).entries()) {
    for (const text of notes.map(textOf)) {
      const stored = { ...text, part, day };
      const samePlace = texts.get(text.place);
      if (samePlace === undefined) texts.set(text.place, [stored]);
      else samePlace.push(stored);
    }
  }
  return texts;
}

const isUndated = ({ ownDays }: Text): boolean => ownDays.includes(undefined);

const copiesOf = ({ place, rows }: Text, stored: StoredTexts): readonly StoredText[] =>
  stored.get(place)?.filter((text) => text.rows.startsWith(rows)) ?? [];

const newestCopyOf = (text: Text, stored: StoredTexts): StoredText | undefined =>
  copiesOf(text, stored).reduce<StoredText | undefined>(
    (newest, copy) => (newest === undefined || countsMore(copy, newest) ? copy : newest),
    undefined,
  );

function missesANewerNote(sent: readonly SentNote[], stored: StoredTexts): boolean {
  const undated = sent.filter(isUndated).flatMap((text) => newestCopyOf(text, stored) ?? []);
  const isSent = ({ place, rows }: Text): boolean =>
    sent.some((text) => text.place === place && text.rows.startsWith(rows));
  return [...stored.values()].flat().some((text) => {
    const newest = {
      part: text.part,
      day:
        text.ownDays
          .map((day) => day ?? text.day)
          .sort()
          .at(-1) ?? "",
    };
    return undated.some((older) => countsMore(newest, older)) && !isSent(text);
  });
}

function saysAnOldNoteAgain(
  sent: readonly SentNote[],
  stored: StoredTexts,
  today: string,
): boolean {
  const facts = sent.filter(({ note }) => !isLabel(note));
  return facts.some((text) => {
    const copy = newestCopyOf(text, stored);
    return copy === undefined || (isUndated(text) && copy.day !== today);
  });
}

function linesToWrite(notes: readonly SentNote[], isWrittenWhole: boolean): Set<PlacedLine> {
  const wanted = new Set<PlacedLine>();
  let isBelowANewLabel = false;
  let notesToKeep = 0;
  for (const { note, isNew } of notes) {
    if (isLabel(note)) {
      isBelowANewLabel = isNew;
      notesToKeep = 0;
    }
    if (isWrittenWhole || isNew || isBelowANewLabel || notesToKeep > 0) {
      for (const line of [...note.names, ...note.lines]) wanted.add(line);
    }
    if (!isLabel(note)) notesToKeep = isNew ? NOTES_BELOW_A_NEW_ONE : notesToKeep - 1;
  }
  return wanted;
}

export interface GrownText {
  readonly text: string;
  readonly hasNewText: boolean;
  readonly leftOut: readonly string[];
}

export function withNewTextOnTop(
  { stored, shownAs, sent }: { stored: string; shownAs: string; sent: string },
  today: string,
): GrownText {
  const old = withoutStamp(stored);
  const known = storedTexts(old);
  const shown = shownAs === "" ? known : storedTexts(withoutStamp(shownAs));
  const timesSent = new Map<string, number>();
  const isStored = (text: Text): boolean => {
    const key = `${text.place}${text.rows}`;
    const times = (timesSent.get(key) ?? 0) + 1;
    timesSent.set(key, times);
    return [known, shown].some((texts) => times <= copiesOf(text, texts).length);
  };
  const own = withoutLeadingStamps(withStoredHeadings(sent));
  const parts: readonly (readonly SentNote[])[] = partsOf(own).map(({ notes }) =>
    notes.map((note) => {
      const text = textOf(note);
      return { ...text, note, isNew: !isStored(text) };
    }),
  );
  const sentNotes = parts.flat();
  const mayLeaveOut = sentNotes.some(({ isNew }) => isNew)
    ? !sentNotes.some(({ note }) => isSentence(note))
    : !saysAnOldNoteAgain(sentNotes, shown, today);
  const isWrittenWhole =
    own.length <= SHORT_TEXT_MAX_CHARS && (!mayLeaveOut || missesANewerNote(sentNotes, shown));
  const added: string[] = [];
  const leftOut: string[] = [];
  for (const notes of parts) {
    const wanted = linesToWrite(notes, isWrittenWhole);
    const lines = notes.flatMap(({ note }) => note.lines);
    const texts = lines.filter((line) => wanted.has(line)).map(({ text }) => text);
    if (texts.length > 0) added.push(`${addedOn(today)}\n${texts.join("\n").trimEnd()}`);
    leftOut.push(...lines.filter((line) => !wanted.has(line)).map(({ text }) => text.trim()));
  }
  return {
    text: [...added, asOldPart(old)].join("\n"),
    hasNewText: added.length > 0,
    leftOut,
  };
}
