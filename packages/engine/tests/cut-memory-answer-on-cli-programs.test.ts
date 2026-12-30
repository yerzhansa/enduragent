import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolSet } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { markUntrustedResult } from "../src/agent/prompt-fence.js";
import { createTurnContext } from "../src/agent/turn-context.js";
import { createMemoryTools } from "../src/sport/memory-tools.js";
import { linesStoredIn, RepeatingAi, type ScriptOfTheAi } from "./helpers/repeating-ai.js";
import {
  cutInTheMiddle,
  previewOfALongAnswer,
  replyThroughClaudeCli,
  replyThroughCodexApp,
  type ScriptedCall,
  type ScriptedReply,
} from "./helpers/scripted-cli-programs.js";

const HISTORY = "cycling-history";
const EQUIPMENT = "cycling-equipment";
const NOTES = "notes";
const HIDDEN = [HISTORY, EQUIPMENT, NOTES].map((name) => ({
  name,
  description: `Facts about ${name}`,
  inject: false,
}));

const KNEE = "- Left knee hurts above 90 rpm since the crash";
const BACK = "- Lower back hurts on long climbs";
const HILLS = "- Recovers slowly after long climbs";
const RIDE = "steady legs and a light wind all the way";
const RIDE_IN_RUSSIAN = "ровный темп и слабый ветер всю дорогу";

const LIMIT_OF_THE_APP = 60_000;
const CODEX = "0.146.0";
const MARGIN = 1.2;
const BYTES_OF_AN_UNKNOWN_MODEL = 10_000 * MARGIN;
const BYTES_OF_A_KNOWN_MODEL = 10_000 * MARGIN * 4;

interface Program {
  readonly program: string;
  readonly run: (reply: ScriptedReply) => Promise<string>;
  readonly cut: (answer: string) => string;
}

const codexApp = (model: string, maxBytes: number): Program => ({
  program: `the Codex app with ${model}`,
  run: (scripted) => replyThroughCodexApp(scripted, CODEX, maxBytes),
  cut: (answer) => cutInTheMiddle(answer, maxBytes),
});
const UNKNOWN_MODEL = codexApp("a model that it does not know", BYTES_OF_AN_UNKNOWN_MODEL);
const KNOWN_MODEL = codexApp("a model of its list", BYTES_OF_A_KNOWN_MODEL);
const CLAUDE: Program = {
  program: "the Claude CLI",
  run: (scripted) => replyThroughClaudeCli(scripted),
  cut: previewOfALongAnswer,
};

const read: ScriptedCall = { name: "memory_read", input: {} };
const BACK_IS_NEW = { section: HISTORY, fact: BACK };

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cut-answer-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const rides = (count: number, text = RIDE): string[] =>
  Array.from({ length: count }, (_, ride) => `- ${ride + 1}: ${text}`);

function withTheInjuryInTheMiddle(lines: readonly string[]): string {
  const middle = Math.floor(lines.length / 2);
  return [...lines.slice(0, middle), KNEE, ...lines.slice(middle)].join("\n");
}

function expectTheInjuryIsCutOut({ cut }: Program): void {
  const answer = JSON.stringify(memory.getContext());
  expect(answer.length).toBeLessThan(LIMIT_OF_THE_APP);
  expect(answer).toContain(KNEE);
  expect(cut(answer)).not.toContain(KNEE);
}

async function reply(
  script: ScriptOfTheAi,
  { run }: Program,
  context: object = {},
): Promise<string[]> {
  const { memory_read, memory_write } = createMemoryTools(memory, HIDDEN);
  const tools = {
    memory_read: markUntrustedResult(memory_read),
    memory_write: markUntrustedResult(memory_write),
  } as ToolSet;
  const ai = new RepeatingAi(memory, { ...script, saveInput: { type: "memory" } });
  const messages = [{ role: "user" as const, content: "Something new happened on the ride." }];
  await run({ model: ai, tools, messages, context });
  return ai.answers;
}

describe("a memory answer that is too long for the program", () => {
  const LONG = [
    { ...UNKNOWN_MODEL, text: "English", lines: rides(300) },
    { ...UNKNOWN_MODEL, text: "Russian", lines: rides(200, RIDE_IN_RUSSIAN) },
    { ...KNOWN_MODEL, text: "English", lines: rides(1_050) },
    { ...CLAUDE, text: "English", lines: rides(1_120) },
    { ...CLAUDE, text: "Russian", lines: rides(1_200, RIDE_IN_RUSSIAN) },
  ];

  describe.each(LONG)("through $program, in $text", ({ lines, ...program }) => {
    beforeEach(() => {
      memory.writeSection(HISTORY, withTheInjuryInTheMiddle(lines));
      expectTheInjuryIsCutOut(program);
    });

    it("does not lose the part that was cut out of a read", async () => {
      await reply({ firstMessages: [[read]], saves: [BACK_IS_NEW] }, program);

      expect(linesStoredIn(memory, HISTORY)).toEqual(
        expect.arrayContaining([...lines, KNEE, BACK]),
      );
    });

    it("does not lose the part that was cut out of a refused save", async () => {
      await reply({ saves: [BACK_IS_NEW] }, program);

      expect(linesStoredIn(memory, HISTORY)).toEqual(
        expect.arrayContaining([...lines, KNEE, BACK]),
      );
    });

    it("still saves a new fact to the long section", async () => {
      await reply({ firstMessages: [[read]], saves: [BACK_IS_NEW] }, program);

      expect(linesStoredIn(memory, HISTORY)).toContain(BACK);
    });

    it("does not lose a part when the same reply saves to the section twice", async () => {
      const second = { section: HISTORY, fact: HILLS, dropsWhatItSaw: true };

      await reply({ saves: [BACK_IS_NEW, second] }, program);

      expect(linesStoredIn(memory, HISTORY)).toEqual(
        expect.arrayContaining([...lines, KNEE, BACK, HILLS]),
      );
    });

    it("keeps the source of the old lines and adds the source of the new one", async () => {
      const garmin = { garmin: true, nonGarmin: false, unknown: false };
      const polar = { garmin: false, nonGarmin: true, unknown: false };
      memory.writeSection(HISTORY, lines.join("\n"), "flush", garmin);
      const turn = createTurnContext({
        language: { language: "en", source: "default", locale: "en-GB" },
        resolvedCs: null,
      });
      turn.provenance.value = polar;

      await reply({ saves: [BACK_IS_NEW] }, program, turn);

      expect(linesStoredIn(memory, HISTORY)).toContain(BACK);
      expect(memory.provenanceForSection(HISTORY)).toEqual({ ...garmin, nonGarmin: true });
    });

    it("does not say that it saved a line that is stored already", async () => {
      const known = { section: HISTORY, fact: BACK, dropsWhatItSaw: true };

      const answers = await reply({ saves: [known, known], messages: 2 }, program);

      expect(answers).toEqual([
        expect.stringContaining('"saved":true'),
        expect.stringContaining('"saved":false'),
      ]);
      expect(linesStoredIn(memory, HISTORY).filter((line) => line === BACK)).toHaveLength(1);
    });

    it("stores each line once", async () => {
      await reply({ firstMessages: [[read]], saves: [BACK_IS_NEW] }, program);

      const stored = linesStoredIn(memory, HISTORY);
      expect(stored).toEqual([...new Set(stored)]);
    });
  });

  const NOTES_OF_TODAY = {
    reason: "the notes of today are long",
    fill: (count: number) => memory.appendDailyNote(rides(count).join("\n")),
  };
  const OTHER_SECTIONS = {
    reason: "the other sections are long",
    fill: (count: number) => memory.writeSection(NOTES, rides(count).join("\n")),
  };

  it.each([
    { ...UNKNOWN_MODEL, ...NOTES_OF_TODAY, count: 300 },
    { ...UNKNOWN_MODEL, ...OTHER_SECTIONS, count: 300 },
    { ...CLAUDE, ...NOTES_OF_TODAY, count: 1_020 },
    { ...CLAUDE, ...OTHER_SECTIONS, count: 1_020 },
  ])(
    "does not lose an injury of a short section through $program when $reason",
    async ({ fill, count, ...program }) => {
      memory.writeSection(EQUIPMENT, rides(130).join("\n"));
      memory.writeSection(HISTORY, `${HILLS}\n${KNEE}`);
      fill(count);

      expectTheInjuryIsCutOut(program);

      await reply({ firstMessages: [[read]], saves: [BACK_IS_NEW] }, program);

      expect(linesStoredIn(memory, HISTORY)).toEqual(expect.arrayContaining([HILLS, KNEE, BACK]));
    },
  );

  it.each([
    { ...UNKNOWN_MODEL, from: 100, to: 300, step: 5 },
    { ...CLAUDE, from: 600, to: 1_000, step: 10 },
  ])(
    "shows a section through $program only when the next save can replace it, for each size",
    async ({ from, to, step, ...program }) => {
      const healed = "- Knee has healed";
      const saves = [{ section: HISTORY, fact: healed, dropsWhatItSaw: true }];
      const counts = new Set<number>();

      for (let count = from; count <= to; count += step) {
        const lines = rides(count, 'the "steady" C:\\ride, велотренажёр');
        memory.writeSection(HISTORY, lines.join("\n"));

        const { length } = await reply({ saves }, program);

        counts.add(length);
        expect(linesStoredIn(memory, HISTORY)).toEqual(
          length === 1 ? expect.arrayContaining([...lines, healed]) : [healed],
        );
      }

      expect([...counts]).toEqual([2, 1]);
    },
  );

  it("saves a correction at once when the whole answer was short enough", async () => {
    memory.writeSection(HISTORY, `${HILLS}\n${KNEE}`);
    memory.appendDailyNote(rides(50).join("\n"));
    const healed = { section: HISTORY, fact: "- Knee has healed", dropsWhatItSaw: true };

    const answers = await reply({ firstMessages: [[read]], saves: [healed] }, UNKNOWN_MODEL);

    expect(answers).toEqual([
      expect.stringContaining(KNEE),
      expect.stringContaining('"saved":true'),
    ]);
    expect(linesStoredIn(memory, HISTORY)).toEqual(["- Knee has healed"]);
  });
});
