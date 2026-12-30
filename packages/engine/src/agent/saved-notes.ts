import type { SavedNote } from "../host-ports.js";
import { truncateUtf16Safe } from "../text-truncate.js";
import type { TurnContext } from "./turn-context.js";

const KEPT_NOTE_CHARS = 1_000;
const NOTE_TOOLS: ReadonlySet<string> = new Set(["memory_write", "ledger_append"]);

function noteIn(tool: string, input: unknown): SavedNote | null {
  if (!NOTE_TOOLS.has(tool)) return null;
  const given = (input ?? {}) as Partial<Record<"type" | "content" | "text", unknown>>;
  const text = tool === "ledger_append" ? given.text : given.content;
  if (typeof text !== "string") return null;
  if (tool === "ledger_append") return { kind: "event", text };
  return { kind: given.type === "daily" ? "daily" : "section", text };
}

export function answerSavedBefore(
  context: TurnContext | undefined,
  tool: string,
  input: unknown,
): object | null {
  const note = noteIn(tool, input);
  if (context === undefined || note === null || note.kind === "section") return null;
  const { before, told } = context.savedNotes;
  const saved = before.filter(({ kind }) => kind === note.kind).map(({ text }) => text);
  const toldOfKind = [...told].filter((key) => key.startsWith(note.kind)).length;
  const key = `${note.kind}:${note.text}`;
  if (toldOfKind >= saved.length || told.has(key)) return null;
  told.add(key);
  return {
    alreadySaved: saved,
    details:
      "Nothing was written now: an earlier try of this reply already saved these facts. Do not save them again in other words. If your fact is a different one, call this tool again with the same input and it is saved.",
  };
}

export function savedInTheSameWords(
  context: TurnContext | undefined,
  tool: string,
  input: unknown,
): boolean {
  const note = noteIn(tool, input);
  if (context === undefined || note === null) return false;
  const words = note.text.trim();
  return context.savedNotes.before.some(
    ({ kind, text }) => kind === note.kind && text.trim() === words,
  );
}

export function keepSavedNote(
  context: TurnContext | undefined,
  tool: string,
  input: unknown,
): void {
  if (context === undefined || !NOTE_TOOLS.has(tool)) return;
  context.turnWrites.notesSaved += 1;
  const note = noteIn(tool, input);
  if (note === null) return;
  context.savedNotes.keep({ ...note, text: truncateUtf16Safe(note.text, KEPT_NOTE_CHARS) });
}
