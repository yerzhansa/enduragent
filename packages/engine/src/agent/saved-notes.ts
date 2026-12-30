import type { SavedNote } from "../host-ports.js";
import { wrapAthleteContextFence } from "./prompt-fence.js";
import { ATHLETE_CONTEXT_MAX_CHARS } from "./system-prompt.js";
import type { TurnContext } from "./turn-context.js";

const NOTE_TOOLS: ReadonlySet<string> = new Set(["memory_write", "ledger_append"]);
const ALREADY_SAVED = {
  alreadySaved: true,
  details:
    "An earlier try of this reply already saved this note, so nothing was written now. Do not save it again.",
} as const;

const RULE_FOR_SAVED_NOTES =
  "Do not save these daily notes or events again, also not in other words. Save every other fact as usual. A fact that is here only as a daily note or an event can still need its own memory section. A fact that is here only as a daily note can still need its own event.";

type NoteInput = Partial<Record<"type" | "content" | "text", unknown>> & {
  readonly date?: string;
  readonly kind?: string;
};

function noteIn(tool: string, input: unknown): SavedNote | null {
  if (!NOTE_TOOLS.has(tool)) return null;
  const given = (input ?? {}) as NoteInput;
  const text = tool === "ledger_append" ? given.text : given.content;
  if (typeof text !== "string") return null;
  if (tool === "ledger_append") return { kind: "event", text, date: given.date, type: given.kind };
  return { kind: given.type === "daily" ? "daily" : "section", text };
}

const plainWords = (text: string): string =>
  text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase().replace(/ ?\.$/u, "");

function isSameNote(saved: SavedNote, note: SavedNote): boolean {
  return (
    saved.kind === note.kind &&
    plainWords(saved.text) === plainWords(note.text) &&
    saved.date === note.date &&
    saved.type === note.type
  );
}

export function answerSavedBefore(
  context: TurnContext | undefined,
  tool: string,
  input: unknown,
): object | null {
  const note = noteIn(tool, input);
  if (context === undefined || note === null || note.kind === "section") return null;
  return context.savedNotes.before.some((saved) => isSameNote(saved, note)) ? ALREADY_SAVED : null;
}

export function nameSavedNotes(message: string, saved: readonly SavedNote[]): string {
  const lines = saved.flatMap(({ kind, text, date, type }) => {
    if (kind === "section") return [];
    const label = kind === "daily" ? ["Daily note"] : ["Event", date, type];
    return [`${label.filter((part) => part !== undefined).join(", ")}: ${text}`];
  });
  if (lines.length === 0) return message;
  const notes = wrapAthleteContextFence({
    text: lines.join("\n"),
    maxChars: ATHLETE_CONTEXT_MAX_CHARS,
  });
  return `${message}\n\nAn earlier try of this reply already saved these notes:\n${notes}\n${RULE_FOR_SAVED_NOTES}`;
}

export function keepSavedNote(
  context: TurnContext | undefined,
  tool: string,
  input: unknown,
): void {
  if (context === undefined || !NOTE_TOOLS.has(tool)) return;
  context.turnWrites.notesSaved += 1;
  const note = noteIn(tool, input);
  if (note !== null) context.savedNotes.keep(note);
}
