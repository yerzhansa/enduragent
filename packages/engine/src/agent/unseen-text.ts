import type { MemoryStorePort } from "../host-ports.js";
import { withoutStamp } from "../sport/lines-in-place.js";
import { above, addedOn, asOldPart, markerOf } from "../sport/memory-parts.js";
import { notesIn, restOfNote, withWholeLists } from "../sport/notes.js";
import { truncateUtf16Safe } from "../text-truncate.js";
import { sanitizeUntrustedText } from "./prompt-fence.js";

export interface ShownText {
  readonly text: string;
  readonly maxChars: number;
}

const BLANK_ENDS = /^(?:[^\S\n]*\n)+|\s+$/gu;

interface ShownRow {
  readonly text: string;
  readonly isShown: boolean;
}

const isHeadingOfASection = ({ text }: ShownRow): boolean => text.startsWith("## ");

function rowsOf({ text, maxChars }: ShownText, section: string): ShownRow[] {
  const shownChars = truncateUtf16Safe(sanitizeUntrustedText(text), maxChars).length;
  let end = -1;
  const rows = text.split("\n").map((row) => {
    end += 1 + sanitizeUntrustedText(row.replace(/\r$/u, "")).length;
    return { text: row, isShown: end <= shownChars };
  });
  const heading = rows.findIndex((row) => row.text === `## ${section}`);
  if (heading < 0) return [];
  const body = rows.slice(heading + 1);
  const next = body.findIndex(isHeadingOfASection);
  return next < 0 ? body : body.slice(0, next);
}

const holdsWords = ({ text }: ShownRow): boolean => sanitizeUntrustedText(text).trim() !== "";

const isStamp = ({ text }: ShownRow): boolean => text.startsWith("_updated: ");

export function amountShown(shown: ShownText, section: string): "all" | "start" | "none" {
  const notes = rowsOf(shown, section).filter((row) => holdsWords(row) && !isStamp(row));
  if (notes.every(({ isShown }) => isShown)) return "all";
  return notes[0]?.isShown === true ? "start" : "none";
}

function partNotShown(shown: ShownText, section: string): string {
  const all = rowsOf(shown, section);
  const start = all.findIndex((row) => !isStamp(row));
  const rows = start < 0 ? [] : all.slice(start);
  const textFrom = (row: number): string =>
    rows
      .slice(row)
      .map(({ text }) => text)
      .join("\n")
      .trimEnd();
  const cut = rows.findIndex((row) => !row.isShown && holdsWords(row));
  if (cut < 0) return "";
  const isMarker = (row: number): boolean => markerOf(rows[row]?.text ?? "") !== undefined;
  const markerRow = [...rows.keys()].filter((row) => row <= cut && isMarker(row)).at(-1) ?? -1;
  if (markerRow === cut) return textFrom(cut);
  const first = markerRow + 1;
  const notes = withWholeLists(notesIn(textFrom(first)));
  const note = notes.filter(({ lines }) => first + (lines[0]?.row ?? 0) <= cut).at(-1);
  if (note === undefined) return asOldPart(textFrom(first), rows[markerRow]?.text);
  const { names, lines } = restOfNote(note, cut - first);
  const rest = textFrom(first + (lines[0]?.row ?? 0));
  return asOldPart([...names.map(({ text }) => text), rest].join("\n"), rows[markerRow]?.text);
}

export function keepingUnseenText(
  memory: MemoryStorePort,
  shown: ShownText,
  today: string,
): Pick<MemoryStorePort, "writeSection"> {
  const notShown = new Map<string, string>();
  const lastKnown = new Map<string, string>();

  const storedIn = (section: string): string =>
    withoutStamp(memory.readSection(section) ?? "").replace(BLANK_ENDS, "");

  const shownFrom = (section: string): string =>
    withoutStamp(
      rowsOf(shown, section)
        .map(({ text }) => text)
        .join("\n"),
    ).replace(BLANK_ENDS, "");

  const isOnlyAddedTo = (section: string): boolean => amountShown(shown, section) === "none";

  function textToKeep(section: string): string {
    const stored = storedIn(section);
    const isChangedElsewhere = stored !== (lastKnown.get(section) ?? shownFrom(section));
    if (isChangedElsewhere) return stored && asOldPart(stored, addedOn(today));
    if (isOnlyAddedTo(section)) return asOldPart(stored);
    return notShown.get(section) ?? partNotShown(shown, section);
  }

  return {
    writeSection(section, content, source, provenance) {
      const kept = textToKeep(section);
      notShown.set(section, kept);
      const day = isOnlyAddedTo(section) ? today : undefined;
      const text = kept === "" ? content : above(content, kept, day);
      memory.writeSection(section, text, source, provenance);
      lastKnown.set(section, storedIn(section));
    },
  };
}
