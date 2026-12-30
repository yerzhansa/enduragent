import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import {
  API_KEY,
  chatThrough,
  CLAUDE_CLI,
  CODEX_API,
  CODEX_APP,
  type ChatRoute,
} from "./helpers/coach-routes.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import {
  cutTheShownTextAt,
  FILLER,
  MEDICAL,
  rides,
  saveBeforeASummary,
  saveTo,
} from "./helpers/long-memory.js";
import { RepeatingAi } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const OLD = "- Weight 70 kg";
const NEW = "- Weight 71 kg";
const MARK = "(date not known)";
const THE_LATER_DATE_COUNTS = /the one with the later date is right, wherever it stands/u;
const THE_UPPER_NOTE_IS_NEWER = /with equal dates or no dates the upper note is newer/u;
const A_MARKED_NOTE_IS_OLD =
  /marked "\(date not known\)" .*older than every note without that mark, also below an "### Added" line/u;
const UPDATED_DATES_NO_NOTE = /"_updated:" .*says nothing about the age of a note/u;

const HOW_TO_WRITE_AN_OLD_NOTE_AGAIN = [
  "never give it today's date",
  'A note without its own date below an "### Added YYYY-MM-DD" line gets that date.',
  'gets "(date not known)" at its end',
  'keeps it, also below an "### Added" line, until the athlete confirms the fact',
  "A fact that the athlete states or confirms now gets today's date and never the mark, also when an equal old note is stored.",
];

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "new-from-old-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("1998-06-08T12:00:00Z") });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const onDay = (day: string): void => void vi.setSystemTime(new Date(`${day}T12:00:00Z`));

const REFUSES_THE_FIRST_SAVE: readonly ChatRoute[] = [API_KEY, CODEX_API];

async function saveThrough(route: ChatRoute, lines: readonly string[]): Promise<void> {
  const saves = lines.map((line) => saveTo(MEDICAL, [line]));
  const refused = REFUSES_THE_FIRST_SAVE.includes(route) ? saves.slice(0, 1) : [];
  const ai = new RepeatingAi(memory, { saves: [], firstMessages: [[...refused, ...saves]] });
  await chatThrough(route, { root: join(root, "chat-with-saves"), memory }, ai);
  expect(ai.answers.map((answer) => answer.includes('"saved":true'))).toEqual([
    ...refused.map(() => false),
    ...saves.map(() => true),
  ]);
}

const instructionsOf = (route: ChatRoute): Promise<string> =>
  chatThrough(route, { root, memory }, new RepeatingAi(memory, { saves: [] }));

const linesOf = (text: string): string[] =>
  text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("_updated: "));

const datesAndWeights = (text: string): string[] =>
  linesOf(text).filter((line) => /^- Weight|^### (?:Added|Earlier)/u.test(line));

const stored = (): string => memory.readSection(MEDICAL) ?? "";

function noteThatCounts(instructions: string, about: string): string | undefined {
  let dayOfThePart = "";
  const notes = linesOf(instructions).flatMap((line, place) => {
    const marker = /^### (?:Added (\S+)|Earlier notes)$/u.exec(line);
    if (marker !== null) dayOfThePart = marker[1] ?? "";
    if (marker !== null || !line.startsWith("- ") || !line.includes(about)) return [];
    const ownDay = line.match(/\d{4}-\d{2}-\d{2}/gu)?.at(-1);
    return [{ line, day: line.includes(MARK) ? "-" : (ownDay ?? dayOfThePart), place }];
  });
  const isKnown = ({ day }: { day: string }): number => (day === "-" ? 0 : 1);
  notes.sort(
    (one, other) =>
      isKnown(other) - isKnown(one) || other.day.localeCompare(one.day) || one.place - other.place,
  );
  return notes[0]?.line;
}

describe.each([API_KEY, CODEX_API, CODEX_APP, CLAUDE_CLI])(
  "the coach's instructions, through $route",
  (route) => {
    const saveInChat = (line: string): Promise<void> => saveThrough(route, [line]);

    beforeEach(() => {
      memory.writeSection(MEDICAL, [OLD, ...rides(900)].join("\n"));
      expect(stored().length).toBeGreaterThan(40_000);
    });

    it("show a correction with its date, before the old fact", async () => {
      onDay("1998-06-10");
      await saveInChat(NEW);

      const instructions = await instructionsOf(route);

      expect(datesAndWeights(instructions)).toEqual([
        "### Added 1998-06-10",
        NEW,
        "### Earlier notes",
        OLD,
      ]);
      expect(instructions).toMatch(THE_LATER_DATE_COUNTS);
    });

    it("show a value that came back as the newest one", async () => {
      onDay("1998-06-10");
      await saveInChat(NEW);
      onDay("1998-06-20");
      await saveInChat(OLD);

      const instructions = await instructionsOf(route);

      expect(datesAndWeights(instructions)).toEqual([
        "### Added 1998-06-20",
        OLD,
        "### Added 1998-06-10",
        NEW,
        "### Earlier notes",
        OLD,
      ]);
    });

    it("show a value that came back on the same day as the newest one", async () => {
      await saveInChat(NEW);
      await saveInChat(OLD);

      const instructions = await instructionsOf(route);

      expect(datesAndWeights(instructions).slice(0, 4)).toEqual([
        "### Added 1998-06-08",
        OLD,
        "### Added 1998-06-08",
        NEW,
      ]);
      expect(instructions).toMatch(THE_UPPER_NOTE_IS_NEWER);
    });

    it.each([
      { how: "the athlete says it again", save: OLD, counts: OLD },
      {
        how: "the AI writes the day of today into the note",
        save: `${OLD} (athlete, 1998-06-20)`,
        counts: `${OLD} (athlete, 1998-06-20)`,
      },
      {
        how: "the AI writes today's day into the note and keeps other words",
        save: "- Weight is 70 kg again (athlete, 1998-06-20)",
        counts: "- Weight is 70 kg again (athlete, 1998-06-20)",
      },
      { how: "the AI only copies it, with the mark", save: `${OLD} ${MARK}`, counts: NEW },
      {
        how: "the AI only copies it, with its own old date",
        save: `${OLD} (athlete, 1998-05-01)`,
        counts: NEW,
      },
    ])("let the right weight count after 70, 71 and 70 kg when $how", async ({ save, counts }) => {
      onDay("1998-06-10");
      await saveInChat(NEW);
      onDay("1998-06-20");
      await saveInChat(save);

      const instructions = await instructionsOf(route);

      expect(noteThatCounts(instructions, "Weight")).toBe(counts);
      expect(instructions).toMatch(THE_LATER_DATE_COUNTS);
      expect(instructions).toMatch(A_MARKED_NOTE_IS_OLD);
    });

    it("let a pain that is back count", async () => {
      const hurts = "- Left knee hurts on climbs";
      memory.writeSection(MEDICAL, [hurts, ...rides(900)].join("\n"));
      onDay("1998-06-10");
      await saveInChat("- Left knee is fine again");
      onDay("1998-06-20");
      await saveInChat(hurts);

      const instructions = await instructionsOf(route);

      expect(noteThatCounts(instructions, "Left knee")).toBe(hurts);
      expect(instructions).toContain(`### Added 1998-06-20\n${hurts}\n`);
    });

    it("show the last day on which a pain that lasts was said", async () => {
      const hurts = "- Left knee hurts on climbs";
      onDay("1998-06-10");
      await saveInChat(hurts);
      onDay("1998-06-20");
      await saveInChat(hurts);

      const instructions = await instructionsOf(route);

      expect(instructions).toContain(
        `### Added 1998-06-20\n${hurts}\n### Added 1998-06-10\n${hurts}\n`,
      );
    });

    it("show a pain that is back on the day on which it went away", async () => {
      const hurts = "- Left knee hurts on climbs";
      const wentAway = `${hurts}\n- Left knee is fine again`;
      await saveInChat(wentAway);
      await saveInChat(hurts);

      const instructions = await instructionsOf(route);

      expect(instructions).toContain(
        `### Added 1998-06-08\n${hurts}\n### Added 1998-06-08\n${wentAway}\n`,
      );
    });

    it("show a note once that the AI saves twice in one reply", async () => {
      onDay("1998-06-10");
      await saveThrough(route, [NEW, NEW]);

      expect(datesAndWeights(await instructionsOf(route))).toEqual([
        "### Added 1998-06-10",
        NEW,
        "### Earlier notes",
        OLD,
      ]);
    });

    it("let a stopped medicine count after the AI wrote the old note again with the mark", async () => {
      const takes = "- Takes Ramipril";
      const stopped = "- Stopped Ramipril (athlete, 1998-06-10)";
      memory.writeSection(MEDICAL, [takes, ...rides(900)].join("\n"));
      onDay("1998-06-10");
      await saveInChat(stopped);
      onDay("1998-06-20");
      await saveInChat(`${takes} every morning ${MARK}`);

      const instructions = await instructionsOf(route);

      expect(instructions).toContain(`### Added 1998-06-20\n${takes} every morning ${MARK}\n`);
      expect(noteThatCounts(instructions, "Ramipril")).toBe(stopped);
      expect(instructions).toMatch(A_MARKED_NOTE_IS_OLD);
    });

    it("take an old value in new words for the newest one when the AI writes no date and no mark", async () => {
      onDay("1998-06-10");
      await saveInChat(NEW);
      onDay("1998-06-20");
      await saveInChat("- Weight is about 70 kg");

      const instructions = await instructionsOf(route);

      expect(noteThatCounts(instructions, "Weight")).toBe("- Weight is about 70 kg");
    });

    it("tell the coach how to write an old note again", async () => {
      const instructions = await instructionsOf(route);

      for (const rule of HOW_TO_WRITE_AN_OLD_NOTE_AGAIN) expect(instructions).toContain(rule);
    });

    it("say that the day of the last save dates no note", async () => {
      onDay("1998-06-10");
      await saveInChat(NEW);
      onDay("1998-06-30");
      memory.writeSection(MEDICAL, stored());

      const instructions = await instructionsOf(route);

      expect(instructions).toContain("_updated: 1998-06-30");
      expect(datesAndWeights(instructions)).toContain("### Added 1998-06-10");
      expect(instructions).toMatch(UPDATED_DATES_NO_NOTE);
    });
  },
);

describe.each(FLUSH_ROUTES)("after a memory save before a summary, through $route", (path) => {
  const dated = ["### Added 1998-06-05", NEW];

  beforeEach(() => {
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, [OLD, ...dated].join("\n"));
    cutTheShownTextAt(memory, NEW);
  });

  it("the note that it did not show keeps its date, below the older value", async () => {
    await saveBeforeASummary(path.llmFor, memory, MEDICAL, [[OLD]]);

    expect(linesOf(stored())).toEqual([OLD, ...dated]);
  });

  it("the coach reads which of the two counts, also when the old value stands on top", async () => {
    await saveBeforeASummary(path.llmFor, memory, MEDICAL, [[OLD]]);
    memory.writeSection(FILLER, "");

    const instructions = await instructionsOf(API_KEY);

    expect(datesAndWeights(instructions)).toEqual([OLD, ...dated]);
    expect(instructions).toMatch(THE_LATER_DATE_COUNTS);
  });

  it("the prompt of the save tells the AI which note counts", async () => {
    const { prompt } = await saveBeforeASummary(path.llmFor, memory, MEDICAL, [[OLD]]);

    expect(prompt).toMatch(THE_LATER_DATE_COUNTS);
    expect(prompt).toMatch(A_MARKED_NOTE_IS_OLD);
    expect(prompt).toMatch(UPDATED_DATES_NO_NOTE);
    for (const rule of HOW_TO_WRITE_AN_OLD_NOTE_AGAIN) expect(prompt).toContain(rule);
  });
});
