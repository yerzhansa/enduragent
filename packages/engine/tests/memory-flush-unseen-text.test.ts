import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { FLUSH_MAX_STEPS, runMemoryFlush } from "../src/agent/memory-flush.js";
import { ATHLETE_CONTEXT_MAX_CHARS } from "../src/agent/system-prompt.js";
import type { LLM } from "../src/llm.js";
import type { GenerateOpts } from "../src/llm-types.js";
import type { MemorySectionSpec } from "../src/sport.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import { linesStoredIn, RepeatingAi, type ScriptOfTheAi } from "./helpers/repeating-ai.js";
import type { ScriptedCall } from "./helpers/scripted-cli-programs.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const FILLER = "notes";
const HISTORY = "cycling-history";
const EQUIPMENT = "cycling-equipment";
const MEDICAL = "medical-history";
const SECTIONS: readonly MemorySectionSpec[] = [FILLER, HISTORY, EQUIPMENT, MEDICAL].map(
  (name) => ({ name, description: `Facts about ${name}` }),
);

const HILLS = "- Recovers slowly after long climbs";
const KNEE = "- Left knee hurts above 90 rpm since the crash";
const BACK = "- Lower back hurts on long climbs";
const SADDLE = "- Saddle raised by 5 mm in May";
const PEDALS = "- New pedals since Friday";
const ASTHMA = "- Asthma, uses an inhaler before hard rides";
const IRON = "- Low iron in the last blood test";

const ADDED = expect.stringMatching(/^### Added \d{4}-\d{2}-\d{2}$/u) as string;
const EARLIER = "### Earlier notes";

const BACK_IS_NEW = { section: HISTORY, fact: BACK };
const PEDALS_ARE_NEW = { section: EQUIPMENT, fact: PEDALS };
const IRON_IS_NEW = { section: MEDICAL, fact: IRON };

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "flush-unseen-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function linesOfLength(chars: number): string {
  let text = "";
  for (let ride = 1; text.length < chars - 120; ride += 1) {
    text += `- Ride ${ride}: steady legs and a light wind all the way\n`;
  }
  return `${text}- ${"x".repeat(chars - text.length - 2)}`;
}

function store(sections: readonly (readonly [string, string])[]): void {
  for (const [name, body] of sections) memory.writeSection(name, body, "chat-tool");
}

function fillMemoryUntilTheLimitIs(position: (context: string) => number): void {
  const start = 1_000;
  memory.writeSection(FILLER, linesOfLength(start), "chat-tool");
  const missing = ATHLETE_CONTEXT_MAX_CHARS - position(memory.getContext());
  memory.writeSection(FILLER, linesOfLength(start + missing), "chat-tool");
  expect(position(memory.getContext())).toBe(ATHLETE_CONTEXT_MAX_CHARS);
}

const fillMemoryUntilTheCutIsAt = (text: string): void =>
  fillMemoryUntilTheLimitIs((context) => context.indexOf(text));

const savesADecision = (day: number): readonly ScriptedCall[] => [
  {
    name: "ledger_append",
    input: { date: `1998-06-0${day}`, kind: "decision", text: `Easy week ${day}` },
  },
];

describe.each(FLUSH_ROUTES)("the memory save before a summary, through $route", ({ llmFor }) => {
  async function flush(script: ScriptOfTheAi, afterTheTextWasShown = (): void => undefined) {
    const llm = llmFor(new RepeatingAi(memory, script));
    let prompt = "";
    const { writes } = await runMemoryFlush({
      llm: {
        generate: (opts: GenerateOpts) => {
          prompt = String(opts.messages?.at(-1)?.content);
          afterTheTextWasShown();
          return llm.generate(opts);
        },
      } as LLM,
      messages: [{ role: "user", content: "Something new happened on the ride today." }],
      memory,
      memorySections: SECTIONS,
    });
    return { prompt, writes };
  }

  const expectStored = (section: string, ...lines: string[]): void =>
    expect(linesStoredIn(memory, section)).toEqual(expect.arrayContaining(lines));

  const expectStoredLines = (...lines: string[]): void =>
    expect(linesStoredIn(memory, HISTORY)).toEqual(lines);

  describe("keeps the old fact and the new one", () => {
    it.each([
      { cut: "right before the injury", at: KNEE },
      { cut: "inside the line of the injury", at: "above 90 rpm" },
      { cut: "after the name of the section", at: HILLS },
      { cut: "before the whole section", at: `## ${HISTORY}` },
    ])("when the text was cut $cut", async ({ at }) => {
      store([
        [FILLER, ""],
        [HISTORY, `${HILLS}\n${KNEE}`],
      ]);
      fillMemoryUntilTheCutIsAt(at);

      await flush({ saves: [BACK_IS_NEW] });

      expectStored(HISTORY, HILLS, KNEE, BACK);
    });

    it("when the text was cut at a heading inside the section", async () => {
      store([
        [FILLER, ""],
        [HISTORY, `${HILLS}\n## Injuries\n${KNEE}`],
      ]);
      fillMemoryUntilTheCutIsAt("### Injuries");

      await flush({ saves: [BACK_IS_NEW] });

      expectStored(HISTORY, HILLS, KNEE, BACK);
    });

    it("when the athlete wrote a heading into the memory file by hand", async () => {
      store([
        [FILLER, ""],
        [HISTORY, `${HILLS}\n## Injuries\n${KNEE}`],
      ]);
      const byHand = memory.readMemory().replace("### Injuries", "## Injuries");
      writeFileSync(join(root, "memory", "MEMORY.md"), byHand);
      fillMemoryUntilTheCutIsAt("## Injuries");

      await flush({ saves: [BACK_IS_NEW] });

      expectStored(HISTORY, HILLS, BACK);
      expectStored("Injuries", KNEE);
    });

    it.each([
      { pace: "one section in each message", savesInOneMessage: 1 },
      { pace: "all sections in one message", savesInOneMessage: 3 },
    ])("of three sections that were not shown: $pace", async ({ savesInOneMessage }) => {
      store([
        [FILLER, ""],
        [HISTORY, KNEE],
        [EQUIPMENT, SADDLE],
        [MEDICAL, ASTHMA],
      ]);
      fillMemoryUntilTheCutIsAt(`## ${HISTORY}`);

      await flush({ saves: [BACK_IS_NEW, PEDALS_ARE_NEW, IRON_IS_NEW], savesInOneMessage });

      expectStored(HISTORY, KNEE, BACK);
      expectStored(EQUIPMENT, SADDLE, PEDALS);
      expectStored(MEDICAL, ASTHMA, IRON);
    });

    it("when the first save of the section comes in the last step", async () => {
      store([
        [FILLER, ""],
        [HISTORY, KNEE],
      ]);
      fillMemoryUntilTheCutIsAt(KNEE);
      const firstMessages = [1, 2, 3, 4].map(savesADecision);
      expect(firstMessages).toHaveLength(FLUSH_MAX_STEPS - 1);

      await flush({ saves: [BACK_IS_NEW], firstMessages });

      expect(memory.readEventsRaw()).toContain("Easy week 4");
      expectStored(HISTORY, KNEE, BACK);
    });

    it("when only the flush before this one showed the section in full", async () => {
      store([
        [FILLER, ""],
        [HISTORY, KNEE],
      ]);
      const { prompt } = await flush({ saves: [BACK_IS_NEW] });
      expect(prompt).toContain(KNEE);
      expectStored(HISTORY, KNEE, BACK);
      fillMemoryUntilTheCutIsAt(KNEE);

      await flush({ saves: [{ section: HISTORY, fact: HILLS }] });

      expectStored(HISTORY, KNEE, BACK, HILLS);
    });

    it("when the flush before this one ended after its first save", async () => {
      store([
        [FILLER, ""],
        [HISTORY, KNEE],
      ]);
      fillMemoryUntilTheCutIsAt(KNEE);

      await flush({ saves: [BACK_IS_NEW], messages: 1 });
      await flush({ saves: [{ section: HISTORY, fact: HILLS }], messages: 1 });

      expectStored(HISTORY, KNEE, BACK, HILLS);
    });

    it("when another chat saved the old fact after the text was shown", async () => {
      store([[HISTORY, HILLS]]);

      await flush({ saves: [BACK_IS_NEW] }, () => store([[HISTORY, `${HILLS}\n${KNEE}`]]));

      expectStored(HISTORY, HILLS, KNEE, BACK);
    });

    it("when another chat saved a note after the text was shown, and two saves follow", async () => {
      const note = ["### Knees", KNEE, "- Swollen after the last race", "- Ice helps"];
      store([[HISTORY, HILLS]]);
      const onlyNew = { section: HISTORY, dropsWhatItSaw: true };

      await flush(
        {
          saves: [
            { ...onlyNew, fact: BACK },
            { ...onlyNew, fact: SADDLE },
          ],
        },
        () => store([[HISTORY, [HILLS, ...note].join("\n")]]),
      );

      expectStoredLines(SADDLE, ADDED, HILLS, ...note);
    });
  });

  it("stops after its last step, and keeps what it saved until then", async () => {
    const llm = llmFor(
      new RepeatingAi(memory, {
        saves: [],
        firstMessages: [1, 2, 3, 4, 5, 6, 7].map(savesADecision),
      }),
    );

    const outcome = await runMemoryFlush({
      llm,
      messages: [{ role: "user", content: "We decided on easy weeks." }],
      memory,
      memorySections: SECTIONS,
    });

    expect(outcome.steps).toBe(FLUSH_MAX_STEPS);
    expect(memory.readEventsRaw()).toContain("Easy week 5");
    expect(memory.readEventsRaw()).not.toContain("Easy week 7");
  });

  describe("keeps the part that it did not show below the text of the AI", () => {
    const HILLS_IN_NEW_WORDS = "- Recovers well after long climbs now";

    function storeWithTheCutAt(text: string, history: string): void {
      store([
        [FILLER, ""],
        [HISTORY, history],
      ]);
      fillMemoryUntilTheCutIsAt(text);
    }

    it("when the AI repeats the lines that it saw", async () => {
      storeWithTheCutAt(KNEE, `${HILLS}\n${KNEE}`);

      await flush({ saves: [BACK_IS_NEW] });

      expectStoredLines(HILLS, BACK, EARLIER, HILLS, KNEE);
    });

    it("when the AI knows the injury from the conversation", async () => {
      storeWithTheCutAt(KNEE, `${HILLS}\n${KNEE}`);

      await flush({ saves: [{ section: HISTORY, fact: KNEE }] });

      expectStoredLines(HILLS, KNEE, EARLIER, HILLS, KNEE);
    });

    it("when two lines of the section have the same words", async () => {
      storeWithTheCutAt("Right knee:", "Left knee:\n- hurts\nRight knee:\n- hurts");
      const fact = `Left knee:\n- hurts\n${BACK}`;

      await flush({ saves: [{ section: HISTORY, fact, dropsWhatItSaw: true }] });

      expectStoredLines("Left knee:", "- hurts", BACK, EARLIER, "Right knee:", "- hurts");
    });

    it("when the same line stands twice under one heading and the cut is between them", async () => {
      store([
        [FILLER, ""],
        [HISTORY, "### Monday\n- Rode 40 km\n- Rode 40 km"],
      ]);
      fillMemoryUntilTheLimitIs((context) => context.lastIndexOf("- Rode 40 km"));
      const fact = `### Monday\n- Rode 40 km\n${BACK}`;

      await flush({ saves: [{ section: HISTORY, fact, dropsWhatItSaw: true }] });

      const kept = ["### Monday", "- Rode 40 km", "- Rode 40 km"];
      expectStoredLines("### Monday", "- Rode 40 km", BACK, EARLIER, ...kept);
    });

    it("when the AI writes a line that it saw in new words", async () => {
      storeWithTheCutAt(KNEE, `${HILLS}\n${KNEE}`);

      await flush({
        saves: [{ section: HISTORY, fact: HILLS_IN_NEW_WORDS, dropsWhatItSaw: true }],
      });

      expectStoredLines(HILLS_IN_NEW_WORDS, EARLIER, HILLS, KNEE);
    });

    it("when a second save writes the line of the first save in new words", async () => {
      storeWithTheCutAt(KNEE, `${HILLS}\n${KNEE}`);

      await flush({
        saves: [BACK_IS_NEW, { section: HISTORY, fact: HILLS_IN_NEW_WORDS, dropsWhatItSaw: true }],
      });

      expectStoredLines(HILLS_IN_NEW_WORDS, EARLIER, HILLS, KNEE);
    });

    it("when the AI writes its own heading in two saves", async () => {
      storeWithTheCutAt(KNEE, `${HILLS}\n${KNEE}`);
      const underAHeading = { section: HISTORY, dropsWhatItSaw: true };

      await flush({
        saves: [
          { ...underAHeading, fact: `## Injuries\n${BACK}` },
          { ...underAHeading, fact: `## Injuries\n${SADDLE}` },
        ],
      });

      expectStoredLines("### Injuries", SADDLE, EARLIER, HILLS, KNEE);
    });
  });

  describe("keeps the part that it did not show with the names above it", () => {
    it.each([
      {
        when: "the AI writes the same words under another label",
        stored: ["Left knee:", "- hurts"],
        cutAt: "Left knee:",
        sent: ["Right knee:", "- hurts"],
        kept: ["Left knee:", "- hurts"],
      },
      {
        when: "the AI writes the same words under another line of an indented list",
        stored: ["- Left knee", "\t- hurts"],
        cutAt: "- Left knee",
        sent: ["- Right knee", "\t- hurts"],
        kept: ["- Left knee", "\t- hurts"],
      },
      {
        when: "the AI changes the order of the headings",
        stored: ["### Healed", "- Broken arm", "### Now", "- Asthma", "- Inhaler every day"],
        cutAt: "- Inhaler every day",
        sent: ["### Now", "- Asthma", "### Healed", "- Broken arm"],
        kept: ["### Now", "- Asthma", "- Inhaler every day"],
      },
      {
        when: "the AI takes out its heading",
        stored: ["### Now", "- Asthma", "- Inhaler every day"],
        cutAt: "- Inhaler every day",
        sent: ["- No asthma any more"],
        kept: ["### Now", "- Asthma", "- Inhaler every day"],
      },
      {
        when: "the AI writes a list under the label that it had for plain text",
        stored: ["Left knee:", "swollen"],
        cutAt: "Left knee:",
        sent: ["Left knee:", "- hurts"],
        kept: ["Left knee:", "swollen"],
      },
      {
        when: "the AI moves the line above it to the right",
        stored: ["- Left knee", "  - hurts"],
        cutAt: "  - hurts",
        sent: ["  - Left knee", "  - Right knee"],
        kept: ["- Left knee", "  - hurts"],
      },
      {
        when: "it stands under a line with two spaces because of a tab",
        stored: ["  - Left knee", "\t- hurts"],
        cutAt: "  - Left knee",
        sent: ["  - Left knee", "  - Right knee"],
        kept: ["  - Left knee", "\t- hurts"],
      },
      {
        when: "the AI writes one heading for two equal ones",
        stored: ["### Now", "- Asthma", "### Now", "- Inhaler every day"],
        cutAt: "- Inhaler every day",
        sent: ["### Now", "- Asthma"],
        kept: ["### Now", "- Inhaler every day"],
      },
      {
        when: "it has no heading and the AI writes one",
        stored: [HILLS, KNEE],
        cutAt: KNEE,
        sent: ["## Now", BACK],
        kept: [HILLS, KNEE],
      },
    ])("when $when", async ({ stored, cutAt, sent, kept }) => {
      store([
        [FILLER, ""],
        [HISTORY, stored.join("\n")],
      ]);
      fillMemoryUntilTheCutIsAt(cutAt);

      await flush({ saves: [{ section: HISTORY, fact: sent.join("\n"), dropsWhatItSaw: true }] });

      const fromTheAi = sent.map((line) => line.replace(/^## /u, "### "));
      const isNothingShown = cutAt === stored[0];
      const marker = isNothingShown ? [ADDED] : [];
      expectStoredLines(...marker, ...fromTheAi, EARLIER, ...kept);
    });
  });

  it.each([
    { shown: "nothing of the section", at: `## ${HISTORY}` },
    { shown: "only the name of the section", at: HILLS },
  ])("adds two saves that hold only new facts when it showed $shown", async ({ at }) => {
    store([
      [FILLER, ""],
      [HISTORY, `${HILLS}\n${KNEE}`],
    ]);
    fillMemoryUntilTheCutIsAt(at);
    const onlyNew = { section: HISTORY, dropsWhatItSaw: true };

    await flush({
      saves: [
        { ...onlyNew, fact: `## Back\n${BACK}` },
        { ...onlyNew, fact: SADDLE },
      ],
    });

    expectStoredLines(ADDED, SADDLE, ADDED, "### Back", BACK, EARLIER, HILLS, KNEE);
  });

  it("keeps the line that it did not show when a later save drops an equal line with details", async () => {
    store([
      [FILLER, ""],
      [HISTORY, "### Now\n- Inhaler\n- Asthma\n- Inhaler"],
    ]);
    fillMemoryUntilTheCutIsAt("- Asthma");
    const details = "### Now\n- Asthma\n### Now\n- Inhaler\n  - Twice a day";
    const save = { section: HISTORY, dropsWhatItSaw: true };

    await flush({
      saves: [
        { ...save, fact: details },
        { ...save, fact: BACK },
      ],
    });

    expectStoredLines(BACK, EARLIER, "### Now", "- Inhaler", "- Asthma", "- Inhaler");
  });

  describe("replaces a section that it showed in full", () => {
    const correction = {
      saves: [{ section: HISTORY, fact: "- Knee has healed", dropsWhatItSaw: true }],
    };

    async function expectTheCorrectionIsSaved(): Promise<void> {
      const { writes } = await flush(correction);

      expect(linesStoredIn(memory, HISTORY)).toEqual(["- Knee has healed"]);
      expect(writes).toBe(1);
    }

    it("in a short memory", async () => {
      store([[HISTORY, `${HILLS}\n${KNEE}`]]);

      await expectTheCorrectionIsSaved();
    });

    it("in a memory that was cut after this section", async () => {
      store([
        [HISTORY, `${HILLS}\n${KNEE}`],
        [FILLER, ""],
        [EQUIPMENT, SADDLE],
      ]);
      fillMemoryUntilTheCutIsAt(SADDLE);

      await expectTheCorrectionIsSaved();
    });

    it("in a memory that fills the limit exactly", async () => {
      store([
        [FILLER, ""],
        [HISTORY, `${HILLS}\n${KNEE}`],
      ]);
      fillMemoryUntilTheLimitIs((context) => context.length);

      await expectTheCorrectionIsSaved();
    });

    it("when the shown text lost a tab and an invisible character of the section", async () => {
      store([[HISTORY, `${HILLS}\tsince May\n- Left knee\u200b hurts`]]);

      await expectTheCorrectionIsSaved();
    });

    it("when an earlier save began with the date line and a Windows line end", async () => {
      store([[HISTORY, HILLS]]);
      const save = { section: HISTORY, dropsWhatItSaw: true };

      await flush({
        saves: [
          { ...save, fact: `_updated: 1998-06-08\r\n${BACK}` },
          { ...save, fact: SADDLE },
        ],
      });

      expect(linesStoredIn(memory, HISTORY)).toEqual([SADDLE]);
    });

    it("when the shown text lost the tab that puts a line under another line", async () => {
      store([[HISTORY, "- Left knee\n\t- hurts\n- Right knee\n\t- hurts"]]);

      await expectTheCorrectionIsSaved();
    });
  });
});
