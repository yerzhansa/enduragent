import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { ATHLETE_CONTEXT_MAX_CHARS } from "../src/agent/system-prompt.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import {
  cutTheShownTextAt,
  FILLER,
  linesShownOf,
  MEDICAL,
  saveBeforeASummary,
} from "./helpers/long-memory.js";
import { linesStoredIn } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const EARLIER = "### Earlier notes";
const GAP = "Some lines are left out here, so the name above may not fit the lines below.";

const item = (line: string): string => `- ${line}`;
const nestedItem = (line: string): string => `  - ${line}`;
const paragraph = (line: string): string => `${line}\n`;
const isGap = (line: string): boolean => line.endsWith(GAP);

const TAKES_NOW = [
  "Salbutamol, two puffs before hard rides (athlete, 1998-03-02)",
  "Vitamin D, 1000 units every morning (athlete, 1998-03-02)",
  "Iron tablets, every second day with juice (athlete, 1998-04-11)",
  "Magnesium in the evening after long rides (athlete, 1998-04-11)",
  "Levothyroxine 50 mcg before breakfast (athlete, 1998-05-20)",
  "Ramipril 2.5 mg in the morning (athlete, 1998-06-08)",
  "Cetirizine in the pollen season (athlete, 1998-06-08)",
  "Omeprazole 20 mg when the stomach hurts (athlete, 1998-07-01)",
];
const KNEE_HURTS = TAKES_NOW.map(
  (_, at) => `Hurts above ${90 + at} rpm on long climbs (athlete, 1998-0${at + 1}-02)`,
);
const ALLERGIES = Array.from({ length: 25 }, (_, at) => `Medicine ${at + 1}, gave a rash`);

const MEDICINES = ["Must not take:", "Aspirin (allergy)", "Takes now", ...TAKES_NOW];
const KNEES = ["### Healed", "Broken arm in 1999", "Current", ...KNEE_HURTS];
const PARAGRAPHS = [
  "Must not take:",
  "Aspirin",
  "Takes now",
  "Salbutamol",
  "Vitamin D",
  "Iron",
  "Magnesium",
  "Levothyroxine",
  "Ramipril",
  "Cetirizine",
  "Omeprazole",
];
const NESTED_LIST = [
  "### Healed",
  "- Broken arm",
  "- Current",
  "- Left knee",
  ...KNEE_HURTS.map(nestedItem),
];
const NAME_BELOW_A_NAME = [
  "- Must not take",
  "  - Painkillers",
  ...Array.from(
    { length: 12 },
    (_, at) => `    - Medicine ${at + 1}, gave a rash that stayed for more than a week`,
  ),
];
const LABEL_BELOW_A_PLAIN_NAME = [
  "### Healed",
  "Broken arm in 1999",
  "Now",
  "Left knee:",
  ...KNEE_HURTS.map(item),
];
const LABEL_BELOW_A_LIST = [
  "### Healed",
  "- Broken arm",
  "- Current",
  "Left knee:",
  ...KNEE_HURTS.map(item),
];
const LABEL_BELOW_THE_NOTES_OF_A_LABEL = [
  "### Must not take",
  "Painkillers:",
  "Aspirin",
  "Takes now",
  "Morning:",
  ...TAKES_NOW,
];
const LABEL_ITEM_BELOW_THE_ITEMS_OF_A_LABEL = [
  "### Healed",
  "- Arm:",
  "- Broken in 1999",
  "- Current",
  "- Left knee:",
  ...KNEE_HURTS.map(item),
];
const LABEL_BELOW_THE_LIST_OF_A_LABEL = [
  "### Must not take",
  "Painkillers:",
  "- Aspirin",
  "- Takes now",
  "Morning:",
  ...TAKES_NOW,
];
const HEADING_BELOW_THE_NOTES_OF_A_HEADING = [
  "### Must not take",
  "#### Painkillers",
  "Aspirin",
  "Takes now",
  "#### Morning",
  ...TAKES_NOW,
];
const HEADINGS_OF_ONE_LEVEL = [
  "### Medicines",
  "### Must not take",
  "- Aspirin",
  "### Takes now",
  ...TAKES_NOW.map(item),
];
const LABELS = ["### Knees", "Left:", "- swollen", "Right:", ...KNEE_HURTS.map(item)];

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gap-line-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function store(lines: readonly string[]): void {
  memory.writeSection(FILLER, "");
  memory.writeSection(MEDICAL, lines.join("\n"));
}

function linesKept(): string[] {
  const lines = linesStoredIn(memory, MEDICAL);
  return lines.slice(lines.lastIndexOf(EARLIER) + 1);
}

function linesTheAiSees(): string[] {
  const shown = memory.getContext().slice(0, ATHLETE_CONTEXT_MAX_CHARS);
  return linesShownOf(MEDICAL, shown.slice(0, shown.lastIndexOf("\n")));
}

const linesBelowAnotherLineThanBefore = (
  kept: readonly string[],
  stored: readonly string[],
): string[] =>
  kept.filter((line, at) => {
    const above = kept[at - 1];
    if (above === undefined || isGap(line) || isGap(above)) return false;
    return above !== stored[stored.indexOf(line) - 1];
  });

const gapLinesInARow = (lines: readonly string[]): string[] =>
  lines.filter((line, at) => isGap(line) && isGap(lines[at - 1] ?? ""));

describe.each(FLUSH_ROUTES)("the memory save before a summary, through $route", ({ llmFor }) => {
  const save = (...lines: string[]) => saveBeforeASummary(llmFor, memory, MEDICAL, [lines]);

  describe("says where it left lines out below a name", () => {
    it.each([
      {
        notes: "medicines that the athlete takes, not below 'Must not take:'",
        stored: MEDICINES,
        cutAt: TAKES_NOW[7],
        kept: ["Must not take:", GAP, ...TAKES_NOW.slice(2)],
      },
      {
        notes: "a knee that hurts, not below 'Healed'",
        stored: KNEES,
        cutAt: KNEE_HURTS[7],
        kept: ["### Healed", GAP, ...KNEE_HURTS.slice(2)],
      },
      {
        notes: "short paragraphs, between the label and the two lines above the cut",
        stored: PARAGRAPHS.map(paragraph),
        cutAt: "Omeprazole",
        kept: ["Must not take:", GAP, "Ramipril", "Cetirizine", "Omeprazole"],
      },
      {
        notes: "an indented list, above the item that holds it and below it",
        stored: NESTED_LIST,
        cutAt: NESTED_LIST.at(-1),
        kept: ["### Healed", item(GAP), "- Left knee", nestedItem(GAP), ...NESTED_LIST.slice(-6)],
      },
      {
        notes: "a nested list, below the name of its name",
        stored: NAME_BELOW_A_NAME,
        cutAt: NAME_BELOW_A_NAME.at(-1),
        kept: [
          "- Must not take",
          "  - Painkillers",
          `    - ${GAP}`,
          ...NAME_BELOW_A_NAME.slice(-5),
        ],
      },
      {
        notes: "a label that can belong to a plain name above it",
        stored: LABEL_BELOW_A_PLAIN_NAME,
        cutAt: LABEL_BELOW_A_PLAIN_NAME.at(-1),
        kept: ["### Healed", GAP, "Left knee:", item(GAP), ...LABEL_BELOW_A_PLAIN_NAME.slice(-6)],
      },
      {
        notes: "a label that can belong to a list item above it",
        stored: LABEL_BELOW_A_LIST,
        cutAt: LABEL_BELOW_A_LIST.at(-1),
        kept: ["### Healed", GAP, "Left knee:", item(GAP), ...LABEL_BELOW_A_LIST.slice(-6)],
      },
      {
        notes: "a label that can belong to a plain name below another label",
        stored: LABEL_BELOW_THE_NOTES_OF_A_LABEL,
        cutAt: TAKES_NOW[7],
        kept: ["### Must not take", GAP, "Morning:", GAP, ...TAKES_NOW.slice(2)],
      },
      {
        notes: "a label in a list that can belong to an item below another label",
        stored: LABEL_ITEM_BELOW_THE_ITEMS_OF_A_LABEL,
        cutAt: LABEL_ITEM_BELOW_THE_ITEMS_OF_A_LABEL.at(-1),
        kept: [
          "### Healed",
          item(GAP),
          "- Left knee:",
          item(GAP),
          ...LABEL_ITEM_BELOW_THE_ITEMS_OF_A_LABEL.slice(-6),
        ],
      },
      {
        notes: "a label below the list of another label",
        stored: LABELS,
        cutAt: LABELS.at(-1),
        kept: ["### Knees", GAP, "Right:", item(GAP), ...LABELS.slice(-6)],
      },
    ])("$notes", async ({ stored, cutAt, kept }) => {
      store(stored);
      cutTheShownTextAt(memory, cutAt ?? "");

      const { prompt } = await save("Low iron");

      expect(prompt).not.toContain(cutAt);
      expect(linesKept()).toEqual(kept);
    });

    it.each([
      { below: "a label", name: "Must not take:", as: "list lines", write: item },
      { below: "a heading", name: "### Allergies", as: "list lines", write: item },
      { below: "a label", name: "Must not take:", as: "plain lines", write: String },
      { below: "a heading", name: "### Allergies", as: "plain lines", write: String },
    ])("25 short $as below $below, which keep their name", async ({ name, write }) => {
      const medicines = ALLERGIES.map(write);
      store([name, ...medicines]);
      cutTheShownTextAt(memory, medicines[24] ?? "");

      await save("Low iron");

      const [first, second, ...rest] = linesKept();
      expect([first, second]).toEqual([name, write(GAP)]);
      expect(rest.length).toBeGreaterThan(5);
      expect(rest).toEqual(medicines.slice(-rest.length));
    });

    it.each([
      { mark: "- ", markOfTheGapLine: "- " },
      { mark: "* ", markOfTheGapLine: "* " },
      { mark: "+ ", markOfTheGapLine: "- " },
      { mark: "3. ", markOfTheGapLine: "- " },
      { mark: "\t- ", markOfTheGapLine: "\t- " },
      { mark: "  ", markOfTheGapLine: "  " },
    ])(
      "in a list with the mark '$mark', once after two saves",
      async ({ mark, markOfTheGapLine }) => {
        const medicines = TAKES_NOW.map((line) => `${mark}${line}`);
        store(["Takes now", ...medicines]);

        for (const cutAt of TAKES_NOW.slice(-2)) {
          cutTheShownTextAt(memory, cutAt);
          await save("Low iron");
        }

        const [name, gapLine, ...rest] = linesKept();
        expect([name, gapLine]).toEqual(["Takes now", `${markOfTheGapLine}${GAP}`]);
        expect(rest).toEqual(medicines.slice(-rest.length));
      },
    );
  });

  it("keeps the label when the AI turned the lines below the gap line into a list", async () => {
    const medicines = TAKES_NOW.map(item);
    store(["Must not take:", GAP, ...medicines]);
    cutTheShownTextAt(memory, medicines[7] ?? "");

    await save("Low iron");

    expect(linesKept()).toEqual(["Must not take:", item(GAP), ...medicines.slice(3)]);
  });

  it.each([
    { place: "the last medicine", cutAt: TAKES_NOW[7] },
    { place: "the first medicine", cutAt: TAKES_NOW[5] },
  ])("keeps a name that is a list item above an empty line, cut at $place", async ({ cutAt }) => {
    const stored = ["Must not take:", "Aspirin (allergy)", "- Takes now"];
    const medicines = TAKES_NOW.slice(5).map(item);
    store([...stored, "", ...medicines]);
    cutTheShownTextAt(memory, item(cutAt ?? ""));

    await save("Low iron");

    expect(linesKept()).toEqual([...stored, ...medicines]);
  });

  describe("over five saves in a row", () => {
    it.each([
      { notes: "medicines", stored: MEDICINES, gapLines: [0, 0, 1, 1, 1] },
      { notes: "knees", stored: KNEES, gapLines: [0, 0, 1, 1, 1] },
      {
        notes: "paragraphs",
        stored: PARAGRAPHS,
        write: paragraph,
        gapLines: [1, 1, 1, 1, 1],
      },
      {
        notes: "a plain name above an empty line",
        stored: ["Current", ...KNEE_HURTS],
        write: (line: string) => (line === "Current" ? paragraph(line) : line),
        gapLines: [0, 0, 0, 1, 1],
      },
      { notes: "an indented list", stored: NESTED_LIST, gapLines: [0, 0, 1, 2, 2] },
      {
        notes: "a label below a plain name",
        stored: LABEL_BELOW_A_PLAIN_NAME,
        gapLines: [1, 1, 1, 2, 2],
      },
      {
        notes: "a label below the plain notes of another label",
        stored: LABEL_BELOW_THE_NOTES_OF_A_LABEL,
        gapLines: [1, 1, 2, 2, 2],
      },
      {
        notes: "a label in a list below the items of another label",
        stored: LABEL_ITEM_BELOW_THE_ITEMS_OF_A_LABEL,
        gapLines: [1, 1, 1, 2, 2],
      },
      {
        notes: "a label below the list of another label",
        stored: LABELS,
        gapLines: [1, 1, 1, 2, 2],
      },
      {
        notes: "a label below a list item that is a name",
        stored: LABEL_BELOW_THE_LIST_OF_A_LABEL,
        gapLines: [1, 1, 2, 2, 2],
      },
      {
        notes: "a heading below a plain name under another heading",
        stored: HEADING_BELOW_THE_NOTES_OF_A_HEADING,
        gapLines: [1, 1, 2, 2, 2],
      },
      {
        notes: "headings of one level below each other",
        stored: HEADINGS_OF_ONE_LEVEL,
        gapLines: [1, 1, 2, 2, 2],
      },
      {
        notes: "25 short plain lines",
        stored: ["Must not take:", ...ALLERGIES],
        gapLines: [1, 1, 1, 1, 1],
      },
      {
        notes: "25 short list lines",
        stored: ["Must not take:", ...ALLERGIES.map(item)],
        gapLines: [1, 1, 1, 1, 1],
      },
    ])(
      "keeps the name and one gap line for each gap: $notes",
      async ({ stored, write = String, gapLines }) => {
        store(stored.map(write));
        const counts: number[] = [];

        for (const cutAt of stored.slice(-5)) {
          cutTheShownTextAt(memory, cutAt);
          await save(`Low iron, seen at ${counts.length + 1} o'clock`);

          const kept = linesKept();
          counts.push(kept.filter(isGap).length);
          expect(kept[0]).toBe(stored[0]);
          expect(linesBelowAnotherLineThanBefore(kept, stored)).toEqual([]);
          expect(gapLinesInARow(kept)).toEqual([]);
          expect(kept).toEqual(expect.arrayContaining(stored.slice(stored.indexOf(cutAt))));
        }

        expect(counts).toEqual(gapLines);
      },
    );

    it("adds one gap line at most with each save when the AI repeats all that it sees", async () => {
      store(MEDICINES);
      const news: string[] = [];

      for (const cutAt of TAKES_NOW.slice(-5)) {
        cutTheShownTextAt(memory, cutAt);
        news.push(`Low iron, seen at ${news.length + 1} o'clock`);
        await save(news.at(-1) ?? "", ...linesTheAiSees());

        const lines = linesStoredIn(memory, MEDICAL);
        expect(lines.filter(isGap).length).toBeLessThanOrEqual(news.length);
        expect(gapLinesInARow(lines)).toEqual([]);
        expect(lines).toEqual(expect.arrayContaining([...MEDICINES, ...news]));
      }
    });
  });

  describe("keeps a note of the athlete that has the words of the gap line", () => {
    const NOTE_WITH_THESE_WORDS = `${GAP} Dr Lee wrote this on the list`;
    const [first = "", second = "", third = "", ...others] = TAKES_NOW;
    it.each([
      {
        note: "a longer note, not shown",
        own: NOTE_WITH_THESE_WORDS,
        cutAt: NOTE_WITH_THESE_WORDS,
      },
      { note: "a longer note, below the cut", own: NOTE_WITH_THESE_WORDS, cutAt: second },
      { note: "exactly this line, not shown", own: GAP, cutAt: GAP },
      { note: "exactly this line, below the cut", own: GAP, cutAt: second },
      { note: "exactly this line, right above the cut", own: GAP, cutAt: third },
    ])("$note", async ({ own, cutAt }) => {
      const stored = ["Takes now", first, second, own, third, ...others];
      store(stored);
      cutTheShownTextAt(memory, cutAt);

      await save("Low iron");

      expect(linesKept()).toEqual(stored);
    });

    it("a longer note, first of the notes above the cut, below a line about left out lines", async () => {
      const notes = [...TAKES_NOW.slice(0, 3), NOTE_WITH_THESE_WORDS, ...TAKES_NOW.slice(3)];
      store(["Takes now:", ...notes]);
      cutTheShownTextAt(memory, TAKES_NOW[6] ?? "");

      await save("Low iron");

      expect(linesKept()).toEqual(["Takes now:", GAP, ...notes.slice(3)]);
    });

    it("exactly this line, further above the cut, as one line about left out lines", async () => {
      store(["Takes now:", first, GAP, second, third, ...others]);
      cutTheShownTextAt(memory, others.at(-1) ?? "");

      await save("Low iron");

      const kept = linesKept();
      expect(kept.slice(0, 2)).toEqual(["Takes now:", GAP]);
      expect(kept.slice(2)).toEqual(TAKES_NOW.slice(2 - kept.length));
    });
  });

  it.each([
    { place: "right before the gap line", cutAt: GAP },
    { place: "inside the gap line", cutAt: "left out here" },
  ])("keeps one gap line when the next text was cut $place", async ({ cutAt }) => {
    store(MEDICINES);
    cutTheShownTextAt(memory, TAKES_NOW[7] ?? "");
    await save("Low iron");
    const kept = linesKept();
    expect(kept.filter(isGap)).toEqual([GAP]);
    cutTheShownTextAt(memory, cutAt);

    await save("Low iron again");

    expect(linesKept()).toEqual(kept);
  });
});
