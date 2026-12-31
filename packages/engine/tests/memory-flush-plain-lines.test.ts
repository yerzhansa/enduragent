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
  HISTORY,
  linesShownOf,
  saveBeforeASummary,
} from "./helpers/long-memory.js";
import { linesStoredIn } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const EARLIER = "### Earlier notes";
const GAP = "Some lines are left out here, so the name above may not fit the lines below.";
const FLUSHES = 20;
const LINE_CHARS = 60;
const MAX_CHARS_KEPT_ABOVE_THE_CUT = 300;
const MAX_GROWTH_OF_A_FLUSH = MAX_CHARS_KEPT_ABOVE_THE_CUT + 2 * LINE_CHARS + EARLIER.length;

const lines = (count: number, words: string, mark = ""): string[] =>
  Array.from({ length: count }, (_, at) => `${mark}${words} ${at + 1} `.padEnd(LINE_CHARS, "."));

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plain-lines-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function storeWithTheCutAt(text: string, stored: readonly string[]): void {
  memory.writeSection(FILLER, "");
  memory.writeSection(HISTORY, stored.join("\n"));
  cutTheShownTextAt(memory, text);
}

const linesTheAiSees = (): string[] => {
  const context = memory.getContext();
  const shown = context.slice(0, ATHLETE_CONTEXT_MAX_CHARS);
  const isCutInALine = context[ATHLETE_CONTEXT_MAX_CHARS] !== "\n";
  return linesShownOf(HISTORY, isCutInALine ? shown.slice(0, shown.lastIndexOf("\n")) : shown);
};

describe.each(FLUSH_ROUTES)("the memory save before a summary, through $route", ({ llmFor }) => {
  it.each([
    { style: "plain lines", mark: "" },
    { style: "list lines", mark: "- " },
  ])(
    "adds little to a long section of $style when the AI repeats what it sees, and loses no line",
    async ({ mark }) => {
      const old = lines(70, "Ride", mark);
      storeWithTheCutAt(old[35] ?? "", old);
      const charsBefore = (memory.readSection(HISTORY) ?? "").length;
      const news = lines(FLUSHES, "News", mark);

      for (const fact of news) {
        await saveBeforeASummary(llmFor, memory, HISTORY, [[fact, ...linesTheAiSees()]]);
      }

      const growth = (memory.readSection(HISTORY) ?? "").length - charsBefore;
      expect(growth).toBeLessThan(FLUSHES * MAX_GROWTH_OF_A_FLUSH);
      expect(linesStoredIn(memory, HISTORY)).toEqual(expect.arrayContaining([...old, ...news]));
    },
    30_000,
  );

  describe("keeps the names, a few lines above the cut and all that it did not show", () => {
    const LEFT = lines(6, "The left knee");
    const RIGHT = lines(7, "The right knee");
    const PILLS = lines(12, "Pill", "- ");
    const LEFT_ITEMS = lines(6, "The left knee", "- ");
    const RIGHT_ITEMS = lines(4, "The right knee", "- ");
    const indented = (item: string): string => `  ${item}`;
    it.each([
      {
        block: "a block of plain lines below a heading",
        stored: ["### Knees", ...RIGHT],
        cutAt: RIGHT[6],
        kept: ["### Knees", GAP, ...RIGHT.slice(2)],
      },
      {
        block: "a block with two names in it, and never the name of the first part",
        stored: ["Left knee", ...LEFT, "Right knee", ...RIGHT.slice(0, 4)],
        cutAt: RIGHT[3],
        kept: [LEFT[5], "Right knee", ...RIGHT.slice(0, 4)],
      },
      {
        block: "a list below a plain line",
        stored: ["Takes now", ...PILLS],
        cutAt: PILLS[10],
        kept: ["Takes now", `- ${GAP}`, ...PILLS.slice(6)],
      },
      {
        block: "a list below the second plain line of a block",
        stored: ["Takes no more", "- Aspirin", "Takes now", ...PILLS],
        cutAt: PILLS[10],
        kept: ["Takes now", `- ${GAP}`, ...PILLS.slice(6)],
      },
      {
        block: "a block with only a short part above the cut",
        stored: ["Left knee", ...LEFT],
        cutAt: LEFT[2],
        kept: ["Left knee", ...LEFT],
      },
      {
        block: "a list with the name of an injury in it",
        stored: ["- Right knee", "- hurts"],
        cutAt: "- hurts",
        kept: ["- Right knee", "- hurts"],
      },
      {
        block: "a list with two names in it, and never the name of the first part",
        stored: ["- Left knee", ...LEFT_ITEMS, "- Right knee", ...RIGHT_ITEMS],
        cutAt: RIGHT_ITEMS[3],
        kept: [LEFT_ITEMS[5], "- Right knee", ...RIGHT_ITEMS],
      },
      {
        block: "a list with an empty line after each item",
        stored: ["- Left knee", ...LEFT_ITEMS, "- Right knee", ...RIGHT_ITEMS].map(
          (item) => `${item}\n`,
        ),
        cutAt: RIGHT_ITEMS[3],
        kept: [LEFT_ITEMS[5], "- Right knee", ...RIGHT_ITEMS],
      },
      {
        block: "an indented list, with the line that its first item belongs to",
        stored: [
          "### Knees",
          "- Left knee",
          ...LEFT_ITEMS.map(indented),
          "- Right knee",
          ...RIGHT_ITEMS.map(indented),
        ],
        cutAt: RIGHT_ITEMS.map(indented)[3],
        kept: [
          "### Knees",
          "- Left knee",
          `  - ${GAP}`,
          LEFT_ITEMS.map(indented)[5],
          "- Right knee",
          ...RIGHT_ITEMS.map(indented),
        ],
      },
    ])("of $block", async ({ stored, cutAt, kept }) => {
      storeWithTheCutAt(cutAt ?? "", stored);

      await saveBeforeASummary(llmFor, memory, HISTORY, [["- Two knees"]]);

      expect(linesStoredIn(memory, HISTORY)).toEqual(["- Two knees", EARLIER, ...kept]);
    });
  });
});
