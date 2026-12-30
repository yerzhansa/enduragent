import { describe, expect, it } from "vitest";
import type { SavedNote } from "../src/host-ports.js";
import { answerSavedBefore, keepSavedNote } from "../src/agent/saved-notes.js";
import { createTurnContext } from "../src/agent/turn-context.js";
import { savedOnlyNotes } from "../src/agent/turn-write-outcomes.js";

const daily = (content: string) => ({ type: "daily", content });
const DAILY: SavedNote = { kind: "daily", text: "Thursdays are off" };

function turn(savedBefore: readonly SavedNote[] = []) {
  const kept: SavedNote[] = [];
  const context = createTurnContext({
    language: { language: "en", locale: "en-GB" } as never,
    resolvedCs: null,
    savedBefore,
    onNoteSaved: (note) => kept.push(note),
  });
  const writes = (tool: string, input: unknown) => answerSavedBefore(context, tool, input) === null;
  return { context, kept, writes };
}

describe("a note that an earlier try saved", () => {
  it("a different note is written at once, each time", () => {
    const { writes } = turn([DAILY]);
    const other = daily("Slept badly");
    expect(writes("memory_write", other)).toBe(true);
    expect(writes("memory_write", other)).toBe(true);
    expect(writes("memory_write", daily("A third fact"))).toBe(true);
  });

  it("two notes in other words that come at once are written", () => {
    const { writes } = turn([DAILY, { kind: "daily", text: "Heavy legs" }]);
    expect(writes("memory_write", daily("No riding on Thursday"))).toBe(true);
    expect(writes("memory_write", daily("Legs feel heavy"))).toBe(true);
  });

  it("the same note is answered each time, also after a different one", () => {
    const { context, writes } = turn([DAILY]);
    expect(writes("memory_write", daily("Slept badly"))).toBe(true);
    for (const _time of [1, 2, 3])
      expect(answerSavedBefore(context, "memory_write", daily(DAILY.text))).toMatchObject({
        alreadySaved: true,
      });
  });

  it("does not answer for another kind", () => {
    const { writes } = turn([DAILY]);
    expect(writes("ledger_append", { text: "Thursdays are off" })).toBe(true);
    expect(writes("memory_write", { type: "memory", section: "goals", content: "A race" })).toBe(
      true,
    );
  });

  it("a section is written again, because it replaces its text", () => {
    const { writes } = turn([{ kind: "section", text: "A race" }]);
    expect(writes("memory_write", { type: "memory", section: "goals", content: "A race" })).toBe(
      true,
    );
  });

  it("says nothing in a first try", () => {
    expect(turn().writes("memory_write", daily("Thursdays are off"))).toBe(true);
  });
});

describe("a note in the same words as one that an earlier try saved", () => {
  const savedIn = (saved: SavedNote, tool: string, input: unknown) =>
    !turn([saved]).writes(tool, input);

  it.each([
    ["the same words", "Thursdays are off", true],
    ["spaces and lines at the ends", " Thursdays are off\n", true],
    ["other words", "No riding on Thursday", false],
    ["more words", "Thursdays are off and my knee hurts", false],
    ["more spaces between the words", "Thursdays  are\noff", true],
    ["other capital letters", "thursdays are OFF", true],
    ["a full stop at the end", "Thursdays are off.", true],
    ["a question mark at the end", "Thursdays are off?", false],
  ])("%s", (_what, content, same) => {
    expect(savedIn(DAILY, "memory_write", daily(content))).toBe(same);
  });

  it("the same letters in another Unicode form are the same words", () => {
    const text = "Caf\u00e9 ride";
    const other = text.normalize("NFD");
    expect(other).not.toBe(text);
    expect(savedIn({ kind: "daily", text }, "memory_write", daily(other))).toBe(true);
  });

  it.each([
    ["No knee pain", "Knee pain"],
    ["Knee pain", "No knee pain"],
    ["FTP is 250", "FTP is 260"],
  ])("%s does not hold %s", (text, content) => {
    expect(savedIn({ kind: "daily", text }, "memory_write", daily(content))).toBe(false);
  });

  it("another kind is another note", () => {
    const text = DAILY.text;
    expect(savedIn(DAILY, "ledger_append", { text })).toBe(false);
    expect(savedIn({ kind: "event", text }, "ledger_append", { text })).toBe(true);
    expect(savedIn({ kind: "event", text }, "memory_write", daily(text))).toBe(false);
  });

  it.each([
    ["the same day and type", {}, true],
    ["another day", { date: "1998-03-10" }, false],
    ["another type", { kind: "illness" }, false],
  ])("an event in the same words, with %s", (_what, other, same) => {
    const event = { date: "1998-03-03", kind: "decision", text: "Rest" };
    const { context, kept } = turn();
    keepSavedNote(context, "ledger_append", event);
    expect(!turn(kept).writes("ledger_append", { ...event, ...other })).toBe(same);
  });

  it.each([
    ["day", { type: "decision" }],
    ["type", { date: "1998-03-03" }],
    ["day and type", {}],
  ])("an event that was kept without its %s is not taken for the same", (_what, known) => {
    const saved: SavedNote = { kind: "event", text: "Rest", ...known };
    const event = { date: "1998-03-03", kind: "decision", text: "Rest" };
    expect(savedIn(saved, "ledger_append", event)).toBe(false);
  });

  it("a note of 1,200 characters is known, and one that ends in another way is not", () => {
    const { context, kept } = turn();
    const long = "Heavy legs. ".repeat(100);
    keepSavedNote(context, "memory_write", daily(`${long}My knee hurts.`));
    const { writes } = turn(kept);
    expect(writes("memory_write", daily(`${long}My knee hurts.`))).toBe(false);
    expect(writes("memory_write", daily(`${long}My back hurts.`))).toBe(true);
  });

  it("a long note with one more fact at its end is not taken for the same", () => {
    const { context, kept } = turn();
    const long = "Heavy legs. ".repeat(100);
    keepSavedNote(context, "memory_write", daily(long));
    const [saved] = kept;
    if (saved === undefined) throw new Error("the note was not kept");
    expect(savedIn(saved, "memory_write", daily(`${long}My knee hurts.`))).toBe(false);
  });

  it("nothing was saved in a first try, or outside a turn", () => {
    expect(turn().writes("memory_write", daily(DAILY.text))).toBe(true);
    expect(answerSavedBefore(undefined, "memory_write", daily(DAILY.text))).toBeNull();
  });
});

describe("what a turn saved", () => {
  it("keeps each note with its kind", () => {
    const { context, kept } = turn();
    keepSavedNote(context, "memory_write", daily("Thursdays are off"));
    keepSavedNote(context, "memory_write", { type: "memory", section: "goals", content: "A race" });
    keepSavedNote(context, "ledger_append", { date: "1998-03-03", kind: "decision", text: "Rest" });
    keepSavedNote(context, "intervals_create_workout", { name: "Ride" });
    expect(kept).toEqual([
      DAILY,
      { kind: "section", text: "A race" },
      { kind: "event", text: "Rest", date: "1998-03-03", type: "decision" },
    ]);
  });

  it("a change of the calendar is more than a note", () => {
    expect(savedOnlyNotes({ writesCommitted: 0, notesSaved: 0 })).toBe(false);
    expect(savedOnlyNotes({ writesCommitted: 2, notesSaved: 2 })).toBe(true);
    expect(savedOnlyNotes({ writesCommitted: 2, notesSaved: 1 })).toBe(false);
  });
});
