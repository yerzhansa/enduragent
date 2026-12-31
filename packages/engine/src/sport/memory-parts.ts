import { withoutLeadingStamps, withStoredHeadings } from "./lines-in-place.js";

const EARLIER_NOTES = "### Earlier notes";
const MARKER_LINE = /^### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)[^\S\n]*(?:\n|$)/u;
const START_OF_A_LINE = /^\s*(?:(?:[-*•+]|\d+[.)])\s)?/u;
const MARK_THAT_IS_READ_AS_A_WORD = /(?:\+|\d+[.)])\s$/u;
const MARKERS_AT_THE_END = /(?:(?:^|\n)### (?:Added \d{4}-\d{2}-\d{2}|Earlier notes)\s*)+$/u;

export const DATE_NOT_KNOWN = "(date not known)";

export const GAP_LINE =
  "Some lines are left out here, so the name above may not fit the lines below.";

const WHAT_A_GAP_LINE_MEANS = `The line "${GAP_LINE}" means that the name above it may not belong to the notes below it: do not assume that it does, keep the line when you copy these notes, and where a wrong name does harm, as with medicines or injuries, ask the athlete before you rely on it.`;

const WHICH_NOTE_COUNTS = `When two stored notes contradict each other, the one with the later date is right, wherever it stands: take the date inside the note, or else the nearest "### Added YYYY-MM-DD" line above it. Notes below "### Earlier notes" and notes without any date are older than dated ones, and with equal dates or no dates the upper note is newer. A note marked "${DATE_NOT_KNOWN}" is the copy of an old one: it is older than every note without that mark, also below an "### Added" line. "_updated:" is only the day of the last save and says nothing about the age of a note.`;

export const HOW_TO_READ_THE_NOTES = `${WHICH_NOTE_COUNTS}

${WHAT_A_GAP_LINE_MEANS}`;

export const HOW_TO_COPY_A_NOTE = `When you write a stored note again and this conversation did not confirm it, never give it today's date. A note without its own date below an "### Added YYYY-MM-DD" line gets that date. A note with no date at all gets "${DATE_NOT_KNOWN}" at its end; a note that has this mark keeps it, also below an "### Added" line, until the athlete confirms the fact. A fact that the athlete states or confirms now gets today's date and never the mark, also when an equal old note is stored.`;

export const SEND_ONLY_WHAT_IS_NEW =
  "send only what is new or changed, and do not copy or re-word stored notes";

export function gapLineAbove(line: string): string {
  const start = START_OF_A_LINE.exec(line)?.[0] ?? "";
  return `${start.replace(MARK_THAT_IS_READ_AS_A_WORD, "- ")}${GAP_LINE}`;
}

export const addedOn = (day: string): string => `### Added ${day}`;

export function markerOf(part: string): string | undefined {
  return MARKER_LINE.exec(part)?.[0].trimEnd();
}

export function asOldPart(text: string, marker = EARLIER_NOTES): string {
  return markerOf(text.trimStart()) === undefined ? `${marker}\n${text}` : text;
}

export const ownTextOf = (content: string): string =>
  withoutLeadingStamps(withStoredHeadings(content)).replace(MARKERS_AT_THE_END, "").trimEnd();

export function above(content: string, oldPart: string, day?: string): string {
  const own = ownTextOf(content);
  if (own === "") return oldPart;
  const text = `${day === undefined ? own : asOldPart(own, addedOn(day))}\n`;
  const isOnTop = oldPart.startsWith(text) && markerOf(oldPart.slice(text.length)) !== undefined;
  return isOnTop ? oldPart : `${text}${oldPart}`;
}
