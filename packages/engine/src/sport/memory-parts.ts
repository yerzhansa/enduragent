import {
  withoutLeadingStamps,
  withoutStamp,
  withStoredHeadings,
  type PlacedLine,
} from "./lines-in-place.js";
import { isFlatList, notesIn, type Note } from "./notes.js";

const EARLIER_NOTES = "### Earlier notes";
const PART_START = /(?=^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)[^\S\n]*$)/mu;
const MARKER_LINE = /^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)[^\S\n]*(?:\n|$)/u;
const MARKERS_AT_THE_END = /(?:(?:^|\n)### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)\s*)+$/u;
const DAY = /\d{4}-\d{2}-\d{2}/gu;
const SHORT_SAVE_MAX_CHARS = 1_000;

export const WHICH_NOTE_COUNTS = `When two stored notes contradict each other, the one with the later date is right, wherever it stands: take the date inside the note, or else the nearest "### Added YYYY-MM-DD" line above it. Notes below "### Earlier notes" and notes without any date are older than dated ones, and with equal dates or no dates the upper note is newer. "_updated:" is only the day of the last save and says nothing about the age of a note.`;

export const addedOn = (day: string): string => `### Added ${day}`;

const lastDayIn = (text: string): string | undefined => text.match(DAY)?.at(-1);

export function markerOf(part: string): string | undefined {
  return MARKER_LINE.exec(part)?.[0].trimEnd();
}

export function asOldPart(text: string, marker = EARLIER_NOTES): string {
  return markerOf(text.trimStart()) === undefined ? `${marker}\n${text}` : text;
}

export function above(content: string, oldPart: string): string {
  const own = withoutLeadingStamps(withStoredHeadings(content)).replace(MARKERS_AT_THE_END, "");
  return own.trim() === "" ? oldPart : `${own.trimEnd()}\n${oldPart}`;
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

const wordsIn = (lines: readonly PlacedLine[]): string =>
  lines.map(({ words, level }) => `${String(level)} ${words}`).join("\n");

function* textsToFind(note: Note): Generator<{ key: string; lines: readonly PlacedLine[] }> {
  const place = wordsIn(note.names);
  const isList = isFlatList(note);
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

function missesANewerNote(sent: ReadonlySet<string>, stored: Map<string, StoredText>): boolean {
  const known = [...sent].flatMap((key) => stored.get(key) ?? []);
  const undated = known.filter(({ ownDay }) => ownDay === undefined);
  return [...stored].some(
    ([key, text]) => !sent.has(key) && undated.some((older) => countsMore(text, older)),
  );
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
  const own = withoutLeadingStamps(withStoredHeadings(sent));
  const parts = partsOf(own).map(({ notes }) =>
    notes.map((note) => ({ note, texts: [...textsToFind(note)] })),
  );
  const keys = new Set(parts.flat().flatMap(({ texts }) => texts.map(({ key }) => key)));
  const isWrittenWhole = own.length <= SHORT_SAVE_MAX_CHARS && missesANewerNote(keys, shown);
  const timesSent = new Map<string, number>();
  const isStored = (key: string): boolean => {
    const times = (timesSent.get(key) ?? 0) + 1;
    timesSent.set(key, times);
    return [known, shown].some((texts) => times <= (texts.get(key)?.times ?? 0));
  };
  const added: string[] = [];
  const leftOut: string[] = [];
  for (const notes of parts) {
    const wanted = new Set<PlacedLine>();
    for (const { note, texts } of notes) {
      const newTexts = texts.filter(({ key }) => isWrittenWhole || !isStored(key));
      for (const line of newTexts.flatMap(({ lines }) => [...note.names, ...lines])) {
        wanted.add(line);
      }
    }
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
