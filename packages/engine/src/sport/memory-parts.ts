import {
  withoutLeadingStamps,
  withoutStamp,
  withStoredHeadings,
  type PlacedLine,
} from "./lines-in-place.js";
import { isFlatList, isLabel, notesIn, type Note } from "./notes.js";

const EARLIER_NOTES = "### Earlier notes";
const PART_START = /(?=^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)[^\S\n]*$)/mu;
const MARKER_LINE = /^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)[^\S\n]*(?:\n|$)/u;
const MARKERS_AT_THE_END = /(?:(?:^|\n)### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)\s*)+$/u;
const DAY = /\d{4}-\d{2}-\d{2}/gu;
const SHORT_TEXT_MAX_CHARS = 1_000;
const NOTES_BELOW_A_NEW_SENTENCE = 2;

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

interface Part {
  readonly day: string;
  readonly notes: readonly Note[];
}

function partsOf(body: string): Part[] {
  return body.split(PART_START).map((part) => ({
    day: lastDayIn(markerOf(part) ?? "") ?? "",
    notes: notesIn(part.replace(MARKER_LINE, "")),
  }));
}

const isSentence = (note: Note): boolean => !isLabel(note) && !isFlatList(note);

const wordsIn = (lines: readonly PlacedLine[]): string =>
  lines.map(({ words, level }) => `${String(level)} ${words}`).join("\n");

const isLong = ({ lines }: Note): boolean =>
  lines.reduce((chars, { text }) => chars + text.length, 0) > SHORT_TEXT_MAX_CHARS;

function* textsToFind(note: Note): Generator<{ key: string; lines: readonly PlacedLine[] }> {
  const { label } = note;
  const isList = isFlatList(note);
  const names =
    isList && isLong(note) ? note.names.filter((name) => name.isHeadingOrLabel) : note.names;
  const isOutsideItsLabel = label !== undefined && !isLabel(note) && !names.includes(label);
  const place = wordsIn(isOutsideItsLabel ? [label, ...names] : names);
  for (const lines of isList ? note.lines.map((line) => [line]) : [note.lines]) {
    yield { key: `${place}\n${isList ? "- " : ""}\n${wordsIn(lines)}`, lines };
  }
}

interface StoredText {
  readonly part: number;
  readonly ownDay: string | undefined;
  readonly day: string;
  readonly times: number;
}

const countsMore = (one: StoredText, other: StoredText): boolean =>
  one.day === other.day ? one.part < other.part : one.day > other.day;

function storedTexts(body: string): Map<string, StoredText> {
  const texts = new Map<string, StoredText>();
  for (const [part, { day, notes }] of partsOf(body).entries()) {
    for (const { key } of notes.flatMap((note) => [...textsToFind(note)])) {
      const ownDay = lastDayIn(key);
      const text = { part, ownDay, day: ownDay ?? day, times: 1 };
      const twin = texts.get(key) ?? { ...text, times: 0 };
      texts.set(key, { ...(countsMore(text, twin) ? text : twin), times: twin.times + 1 });
    }
  }
  return texts;
}

interface SentText {
  readonly key: string;
  readonly lines: readonly PlacedLine[];
  readonly isNew: boolean;
}

interface SentNote {
  readonly note: Note;
  readonly texts: readonly SentText[];
}

function missesANewerNote(sent: ReadonlySet<string>, stored: Map<string, StoredText>): boolean {
  const known = [...sent].flatMap((key) => stored.get(key) ?? []);
  const undated = known.filter(({ ownDay }) => ownDay === undefined);
  return [...stored].some(
    ([key, text]) => !sent.has(key) && undated.some((older) => countsMore(text, older)),
  );
}

function saysAnOldNoteAgain(
  sent: readonly SentNote[],
  stored: Map<string, StoredText>,
  today: string,
): boolean {
  const facts = sent.filter(({ note }) => !isLabel(note)).flatMap(({ texts }) => texts);
  const known = facts.map(({ key }) => stored.get(key));
  return known.some((text) => text?.ownDay === undefined && text?.day !== today);
}

function linesToWrite(notes: readonly SentNote[], isWrittenWhole: boolean): Set<PlacedLine> {
  const wanted = new Set<PlacedLine>();
  let isBelowANewLabel = false;
  let sentencesToKeep = 0;
  for (const { note, texts } of notes) {
    if (isLabel(note)) isBelowANewLabel = false;
    if (!isSentence(note)) sentencesToKeep = 0;
    const isWhole = isWrittenWhole || isBelowANewLabel || sentencesToKeep > 0;
    const written = texts.filter(({ isNew }) => isWhole || isNew);
    for (const line of written.flatMap(({ lines }) => [...note.names, ...lines])) wanted.add(line);
    const isNew = texts.some((text) => text.isNew);
    if (isNew && isLabel(note)) isBelowANewLabel = true;
    sentencesToKeep = isNew && isSentence(note) ? NOTES_BELOW_A_NEW_SENTENCE : sentencesToKeep - 1;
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
  const isStored = (key: string): boolean => {
    const times = (timesSent.get(key) ?? 0) + 1;
    timesSent.set(key, times);
    return [known, shown].some((texts) => times <= (texts.get(key)?.times ?? 0));
  };
  const own = withoutLeadingStamps(withStoredHeadings(sent));
  const parts: readonly (readonly SentNote[])[] = partsOf(own).map(({ notes }) =>
    notes.map((note) => ({
      note,
      texts: [...textsToFind(note)].map((text) => ({ ...text, isNew: !isStored(text.key) })),
    })),
  );
  const sentNotes = parts.flat();
  const sentTexts = sentNotes.flatMap(({ texts }) => texts);
  const keys = new Set(sentTexts.map(({ key }) => key));
  const mayLeaveOut = sentTexts.some(({ isNew }) => isNew)
    ? !sentNotes.some(({ note }) => isSentence(note))
    : !saysAnOldNoteAgain(sentNotes, shown, today);
  const isWrittenWhole =
    own.length <= SHORT_TEXT_MAX_CHARS && (!mayLeaveOut || missesANewerNote(keys, shown));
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
