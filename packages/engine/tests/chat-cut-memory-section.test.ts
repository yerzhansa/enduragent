import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { Tool } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Memory } from "../../core/src/memory/store.js";
import { CoachAgent } from "../src/agent/coach-agent.js";
import { ATHLETE_CONTEXT_MAX_CHARS } from "../src/agent/system-prompt.js";
import type { Sport } from "../src/sport.js";
import { getEffectiveSections } from "../src/sport/effective-sections.js";
import { createMemoryTools } from "../src/sport/memory-tools.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import { linesStoredIn, RepeatingAi, type ScriptOfTheAi } from "./helpers/repeating-ai.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const FILLER = "person";
const MEDICAL = "medical-history";
const HIDDEN = "cycling-history";
const HIDDEN_SECTIONS = getEffectiveSections(cyclingSport)
  .filter(({ inject }) => inject === false)
  .map(({ name }) => name);

const ALLERGY = "- Allergic to bee stings";
const ASTHMA = "- Asthma, uses an inhaler before hard rides";
const IRON = "- Low iron in the last blood test";
const IRON_IS_NEW = { section: MEDICAL, fact: IRON };

const sport: Sport = {
  ...cyclingSport,
  tools: ({ memory }) => {
    const tools = createMemoryTools(memory, getEffectiveSections(cyclingSport));
    return (["memory_read", "memory_write"] as const).map((name) => ({
      name,
      description: tools[name].description ?? "",
      inputSchema: z.unknown(),
      tool: tools[name] as Tool,
    }));
  },
};

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "chat-cut-section-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const instructionsHold = (): string => memory.getContext({ excludeSections: HIDDEN_SECTIONS });

function fillMemoryUntilTheLimitIs(position: (context: string) => number): void {
  memory.writeSection(FILLER, "- x");
  const missing = ATHLETE_CONTEXT_MAX_CHARS - position(instructionsHold());
  memory.writeSection(FILLER, `- ${"x".repeat(missing + 1)}`);
  expect(position(instructionsHold())).toBe(ATHLETE_CONTEXT_MAX_CHARS);
}

describe.each(FLUSH_ROUTES)("a save to a normal memory section in Chat, through $route", (path) => {
  async function chat(script: ScriptOfTheAi): Promise<RepeatingAi> {
    const ai = new RepeatingAi(memory, { ...script, saveInput: { type: "memory" } });
    const llm = path.llmFor(ai);
    const agent = new CoachAgent(sport, {
      ...baseAgentConfig(root),
      memory,
      modelTransportDecorator: () => ({ generate: ({ options }) => llm.generate(options) }),
    });
    await agent.chat("chat-1", "I had a blood test.");
    return ai;
  }

  it.each([
    { cut: "right before the old fact", at: ASTHMA },
    { cut: "inside the line of the old fact", at: "before hard rides" },
    { cut: "before the whole section", at: `## ${MEDICAL}` },
  ])("keeps the old fact and the new one when the text was cut $cut", async ({ at }) => {
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, `${ALLERGY}\n${ASTHMA}`);
    fillMemoryUntilTheLimitIs((context) => context.indexOf(at));

    await chat({ saves: [IRON_IS_NEW] });

    expect(linesStoredIn(memory, MEDICAL)).toEqual([ALLERGY, ASTHMA, IRON]);
  });

  it("keeps the facts of a cut section when the coach read the hidden sections first", async () => {
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, ASTHMA);
    memory.writeSection(HIDDEN, "- Left knee hurts above 90 rpm");
    fillMemoryUntilTheLimitIs((context) => context.indexOf(ASTHMA));

    const firstMessages = [[{ name: "memory_read", input: {} }]];
    const { answers } = await chat({ firstMessages, saves: [IRON_IS_NEW] });

    expect(answers[0]).toContain("Left knee hurts");
    expect(linesStoredIn(memory, MEDICAL)).toEqual([ASTHMA, IRON]);
  });

  it("does not save at once when a line that was not shown would stand under another label", async () => {
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, "Left knee:\n- hurts");
    fillMemoryUntilTheLimitIs((context) => context.indexOf(`## ${MEDICAL}`));
    const fact = "Left knee:\nRight knee:\n- hurts";

    const { answers } = await chat({
      saves: [{ section: MEDICAL, fact, dropsWhatItSaw: true }],
      messages: 1,
    });

    expect(answers).toEqual([expect.stringContaining('"saved":false')]);
    expect(linesStoredIn(memory, MEDICAL)).toEqual(["Left knee:", "- hurts"]);
  });

  it("takes out an old fact of a cut section after the coach was shown the section", async () => {
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, ASTHMA);
    fillMemoryUntilTheLimitIs((context) => context.indexOf(ASTHMA));
    const healed = { section: MEDICAL, fact: "- No asthma any more", dropsWhatItSaw: true };

    const { answers } = await chat({ saves: [healed] });

    expect(answers).toEqual([
      expect.stringContaining(ASTHMA),
      expect.stringContaining('"saved":true'),
    ]);
    expect(linesStoredIn(memory, MEDICAL)).toEqual(["- No asthma any more"]);
  });

  describe("corrects a section that was shown in full at once", () => {
    const healed = { section: MEDICAL, fact: "- No asthma any more", dropsWhatItSaw: true };

    async function expectTheFirstSaveCorrectsIt(): Promise<void> {
      const { answers } = await chat({ saves: [healed] });

      expect(answers).toEqual([expect.stringContaining('"saved":true')]);
      expect(linesStoredIn(memory, MEDICAL)).toEqual(["- No asthma any more"]);
    }

    it("in a short memory", async () => {
      memory.writeSection(MEDICAL, `${ALLERGY}\tsince 1998\n- Asth\u200bma`);

      await expectTheFirstSaveCorrectsIt();
    });

    it("in a memory that was cut after this section", async () => {
      memory.writeSection(MEDICAL, ASTHMA);
      memory.writeSection(FILLER, "");
      memory.writeSection("goals", "- Ride 200 km in one day");
      fillMemoryUntilTheLimitIs((context) => context.indexOf("- Ride 200 km"));

      await expectTheFirstSaveCorrectsIt();
    });

    it("in a memory whose limit is right after the last letter of this section", async () => {
      memory.writeSection(FILLER, "");
      memory.writeSection(MEDICAL, ASTHMA);
      memory.writeSection("goals", "- Ride 200 km in one day");
      fillMemoryUntilTheLimitIs((context) => context.indexOf(ASTHMA) + ASTHMA.length);

      await expectTheFirstSaveCorrectsIt();
    });
  });
});
