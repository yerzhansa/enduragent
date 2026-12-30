import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolSet } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { markUntrustedResult } from "../src/agent/prompt-fence.js";
import { createMemoryTools } from "../src/sport/memory-tools.js";
import { linesStoredIn, RepeatingAi, type ScriptOfTheAi } from "./helpers/repeating-ai.js";
import {
  cutInTheMiddle,
  replyThroughCodexApp,
  type ScriptedCall,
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

function expectTheInjuryIsCutOut(maxBytes: number): void {
  const answer = JSON.stringify(memory.getContext());
  expect(answer.length).toBeLessThan(LIMIT_OF_THE_APP);
  expect(answer).toContain(KNEE);
  expect(cutInTheMiddle(answer, maxBytes)).not.toContain(KNEE);
}

async function reply(script: ScriptOfTheAi, answerMaxBytes: number): Promise<string[]> {
  const { memory_read, memory_write } = createMemoryTools(memory, HIDDEN);
  const tools = {
    memory_read: markUntrustedResult(memory_read),
    memory_write: markUntrustedResult(memory_write),
  } as ToolSet;
  const ai = new RepeatingAi(memory, { ...script, saveInput: { type: "memory" } });
  const messages = [{ role: "user" as const, content: "Something new happened on the ride." }];
  await replyThroughCodexApp({ model: ai, tools, messages, context: {} }, CODEX, answerMaxBytes);
  return ai.answers;
}

describe("a memory answer that the Codex app cuts in the middle", () => {
  const LONG = [
    {
      model: "a model that Codex does not know",
      maxBytes: BYTES_OF_AN_UNKNOWN_MODEL,
      lines: rides(300),
    },
    {
      model: "a model that Codex does not know, in Russian",
      maxBytes: BYTES_OF_AN_UNKNOWN_MODEL,
      lines: rides(200, RIDE_IN_RUSSIAN),
    },
    {
      model: "a model of the list of Codex",
      maxBytes: BYTES_OF_A_KNOWN_MODEL,
      lines: rides(1_050),
    },
  ];

  describe.each(LONG)("with $model", ({ maxBytes, lines }) => {
    beforeEach(() => {
      memory.writeSection(HISTORY, withTheInjuryInTheMiddle(lines));
      expectTheInjuryIsCutOut(maxBytes);
    });

    it("does not lose the part that was cut out of a read", async () => {
      await reply({ firstMessages: [[read]], saves: [BACK_IS_NEW] }, maxBytes);

      expect(linesStoredIn(memory, HISTORY)).toEqual(
        expect.arrayContaining([...lines, KNEE, BACK]),
      );
    });

    it("does not lose the part that was cut out of a refused save", async () => {
      await reply({ saves: [BACK_IS_NEW] }, maxBytes);

      expect(linesStoredIn(memory, HISTORY)).toEqual(
        expect.arrayContaining([...lines, KNEE, BACK]),
      );
    });

    it("still saves a new fact to the long section", async () => {
      await reply({ firstMessages: [[read]], saves: [BACK_IS_NEW] }, maxBytes);

      expect(linesStoredIn(memory, HISTORY)).toContain(BACK);
    });
  });

  it.each([
    {
      reason: "the notes of today are long",
      fill: () => memory.appendDailyNote(rides(300).join("\n")),
    },
    {
      reason: "the other sections are long",
      fill: () => memory.writeSection(NOTES, rides(300).join("\n")),
    },
  ])("does not lose an injury of a short section when $reason", async ({ fill }) => {
    memory.writeSection(EQUIPMENT, rides(130).join("\n"));
    memory.writeSection(HISTORY, `${HILLS}\n${KNEE}`);
    fill();

    expectTheInjuryIsCutOut(BYTES_OF_AN_UNKNOWN_MODEL);

    await reply({ firstMessages: [[read]], saves: [BACK_IS_NEW] }, BYTES_OF_AN_UNKNOWN_MODEL);

    expect(linesStoredIn(memory, HISTORY)).toEqual(expect.arrayContaining([HILLS, KNEE, BACK]));
  });

  it("saves a correction at once when the whole answer was short enough", async () => {
    memory.writeSection(HISTORY, `${HILLS}\n${KNEE}`);
    memory.appendDailyNote(rides(50).join("\n"));
    const healed = { section: HISTORY, fact: "- Knee has healed", dropsWhatItSaw: true };

    const answers = await reply(
      { firstMessages: [[read]], saves: [healed] },
      BYTES_OF_AN_UNKNOWN_MODEL,
    );

    expect(answers).toEqual([
      expect.stringContaining(KNEE),
      expect.stringContaining('"saved":true'),
    ]);
    expect(linesStoredIn(memory, HISTORY)).toEqual(["- Knee has healed"]);
  });
});
