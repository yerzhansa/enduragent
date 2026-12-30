import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { HISTORY, PROGRAMS, replyThrough, rides, saveTo } from "./helpers/long-memory.js";
import { linesStoredIn } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const DAY_OF_THE_OLD_NOTE = "1998-11-02";
const THE_NEXT_DAY = "1998-11-03";
const COPIED_RIDES = ["### Rides", ...rides(30)];
const SIZES = [
  { size: "short", copied: [] as readonly string[] },
  { size: "long", copied: COPIED_RIDES },
];
const DAYS = [
  { when: "on the same day", day: DAY_OF_THE_OLD_NOTE },
  { when: "on a later day", day: THE_NEXT_DAY },
];
const SIZES_AND_DAYS = SIZES.flatMap((size) => DAYS.map((day) => ({ ...size, ...day })));

const goTo = (day: string): void => void vi.setSystemTime(new Date(`${day}T12:00:00Z`));
const withWords = (lines: readonly string[]): string[] => lines.filter((line) => line !== "");

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "whole-list-"));
  memory = new Memory(root);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(PROGRAMS)("a list in a section that is too long for $program", (program) => {
  const save = async (lines: readonly string[]): Promise<{ data: Record<string, unknown> }> => {
    const [answer = ""] = await replyThrough(program, memory, [[saveTo(HISTORY, lines)]]);
    return JSON.parse(answer);
  };

  async function storeOnTheFirstDay(lines: readonly string[]): Promise<void> {
    goTo(DAY_OF_THE_OLD_NOTE);
    memory.writeSection(HISTORY, ["### Rides", ...rides(program.rides)].join("\n"));
    await save(lines);
    expect(topOfTheSection(lines.length + 2)).toEqual(
      [
        `### Added ${DAY_OF_THE_OLD_NOTE}`,
        ...withWords(lines),
        "### Earlier notes",
        "### Rides",
      ].slice(0, lines.length + 2),
    );
  }

  const topOfTheSection = (count: number): string[] =>
    linesStoredIn(memory, HISTORY).slice(0, count);

  async function expectOnTop(
    sent: readonly string[],
    copied: readonly string[],
    day: string,
  ): Promise<void> {
    goTo(day);
    const before = linesStoredIn(memory, HISTORY);

    const { data } = await save([...sent, ...copied]);

    expect(data).toMatchObject({ saved: true });
    expect(linesStoredIn(memory, HISTORY)).toEqual([
      `### Added ${day}`,
      ...withWords(sent),
      ...before,
    ]);
  }

  describe.each(SIZES_AND_DAYS)("in a $size save, $when", ({ copied, day }) => {
    it.each([
      {
        what: "a known item below a new name",
        stored: ["- Right knee", "- hurts"],
        sent: ["- Left knee", "- hurts"],
      },
      {
        what: "a known name and a known item that stood apart",
        stored: ["- Right knee", "- hurts", "- Left knee", "- is fine"],
        sent: ["- Left knee", "- hurts"],
      },
      {
        what: "a known item below a new name, with an empty line between them",
        stored: ["- Right knee", "", "- hurts"],
        sent: ["- Left knee", "", "- hurts"],
      },
      {
        what: "known items that stood apart, with empty lines between them",
        stored: ["- Right knee", "", "- hurts", "", "- Left knee", "", "- is fine"],
        sent: ["- Left knee", "", "- hurts"],
      },
      {
        what: "known items in another order",
        stored: ["- Left knee", "- hurts", "- Right knee", "- is fine"],
        sent: ["- Right knee", "- is fine", "- Left knee", "- hurts"],
      },
      {
        what: "a known item above a new one",
        stored: ["- Left knee", "- hurts"],
        sent: ["- Left knee", "- is fine"],
      },
      {
        what: "a known list below a new sentence",
        stored: ["Right knee.", "", "- hurts"],
        sent: ["Left knee.", "", "- hurts"],
      },
      {
        what: "a known sentence below a new item",
        stored: ["- Right knee", "", "Hurts on climbs"],
        sent: ["- Left knee", "", "Hurts on climbs"],
      },
    ])("stands whole on top: $what", async ({ stored, sent }) => {
      await storeOnTheFirstDay(stored);

      await expectOnTop(sent, copied, day);
    });
  });

  it.each([
    {
      what: "a new name is the first of its items",
      stored: ["- Right knee", ...rides(40)],
      sent: ["- Left knee", ...rides(40)],
    },
    {
      what: "a name without a colon above it is new",
      stored: ["Right knee", "", ...rides(40)],
      sent: ["Left knee", "", ...rides(40)],
    },
  ])("stands whole on top when it is long and $what", async ({ stored, sent }) => {
    await storeOnTheFirstDay(stored);

    await expectOnTop(sent, [], THE_NEXT_DAY);
  });

  it("stands whole on top when only one of its known items has a date", async () => {
    const weight = "- Weight 70 kg";
    await storeOnTheFirstDay([weight, "- Rode 50 km (1998-06-08)"]);
    goTo("1998-11-20");
    await save(["- Weight 71 kg"]);

    await expectOnTop([weight, "- Rode 50 km (1998-06-08)"], [], "1998-12-05");
  });

  describe("is left out when it is stored in one piece already", () => {
    const LEFT_KNEE = ["- Left knee", "- hurts"];
    const NEW_NOTE = ["### Sleep", "- Eight hours"];

    it.each([
      { where: "as the whole list", stored: LEFT_KNEE },
      { where: "inside a longer list", stored: ["- Sleeps well", ...LEFT_KNEE, "- since June"] },
    ])("$where, and the answer names it", async ({ stored }) => {
      await storeOnTheFirstDay(stored);
      const before = linesStoredIn(memory, HISTORY);

      const { data } = await save([...LEFT_KNEE, ...NEW_NOTE]);

      expect(data).toMatchObject({ saved: true, notAdded: LEFT_KNEE });
      expect(data.note).toContain("The lines in notAdded were left out");
      expect(linesStoredIn(memory, HISTORY)).toEqual([
        `### Added ${DAY_OF_THE_OLD_NOTE}`,
        ...NEW_NOTE,
        ...before,
      ]);
    });
  });
});
