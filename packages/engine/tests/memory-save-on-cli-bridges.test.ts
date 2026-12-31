import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { runMemoryFlush } from "../src/agent/memory-flush.js";
import type { EngineConfig, EngineLlmProvider } from "../src/host-ports.js";
import type { GenerateOpts } from "../src/llm-types.js";
import { LLM } from "../src/llm.js";
import type { MemorySectionSpec } from "../src/sport.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { cutTheShownTextAt, FILLER } from "./helpers/long-memory.js";
import { testModelProfiles } from "./helpers/model-profiles.js";
import {
  claudeProgram,
  codexProgram,
  type OfferedToolsProgram,
  type ProgramModel,
} from "./helpers/offered-tools-programs.js";
import { linesStoredIn } from "./helpers/repeating-ai.js";

const SECTION = "medical-history";
const FACT = "- Allergic to ibuprofen (athlete, 1998-03-02)";
const EVENT = "Left knee pain after the long ride, cut the ride short";
const SECTIONS: readonly MemorySectionSpec[] = [
  { name: "goals", description: "Athlete goals" },
  { name: SECTION, description: "Chronic conditions, allergies and medication" },
];
const CHAT: ModelMessage[] = [
  { role: "user", content: "I am allergic to ibuprofen. My left knee hurt on the long ride." },
  { role: "assistant", content: "Then no ibuprofen. Rest the knee for two days." },
  { role: "user", content: "I cut the ride short." },
  { role: "assistant", content: "Good call. We look at it again on Friday." },
];

const GAP_LINE = "Some lines are left out here, so the name above may not fit the lines below.";
const LAST_MEDICINE = "Omeprazole 20 mg when the stomach hurts (athlete, 1998-07-01)";
const MEDICINES = [
  "Must not take:",
  "Aspirin (allergy)",
  "Takes now",
  "Salbutamol, two puffs before hard rides (athlete, 1998-03-02)",
  "Vitamin D, 1000 units every morning (athlete, 1998-03-02)",
  "Iron tablets, every second day with juice (athlete, 1998-04-11)",
  "Magnesium in the evening after long rides (athlete, 1998-04-11)",
  "Levothyroxine 50 mcg before breakfast (athlete, 1998-05-20)",
  "Ramipril 2.5 mg in the morning (athlete, 1998-06-08)",
  "Cetirizine in the pollen season (athlete, 1998-06-08)",
  LAST_MEDICINE,
];

const savesTheNewFacts: ProgramModel = () => ({
  calls: [
    { name: "memory_write", input: { section: SECTION, content: FACT } },
    { name: "ledger_append", input: { date: "1998-03-02", kind: "illness", text: EVENT } },
  ],
  text: "Saved.",
});

const PROGRAMS: readonly {
  readonly program: string;
  readonly provider: EngineLlmProvider;
  readonly model: string;
  readonly start: (model: ProgramModel) => OfferedToolsProgram;
}[] = [
  {
    program: "Claude Code",
    provider: "claude-cli",
    model: "haiku",
    start: (model) => claudeProgram(model),
  },
  {
    program: "the Codex app",
    provider: "codex-agent",
    model: "gpt-6.2-sol",
    start: codexProgram,
  },
];

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-save-bridge-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function llmThrough(
  program: OfferedToolsProgram,
  provider: EngineLlmProvider,
  model: string,
): Pick<LLM, "generate"> {
  const config = {
    dataSource: "platform",
    llm: { provider, model, apiKey: "" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "",
    },
    models: testModelProfiles({ provider, chat: model }),
    contextWindowTokens: 200_000,
    compactContextWindowTokens: 200_000,
  } satisfies EngineConfig;
  return new LLM(config, {
    ...llmTestPorts(),
    modelTransportDecorator: () => program.transport,
  });
}

function saveMemory(llm: Pick<LLM, "generate">) {
  return runMemoryFlush({
    llm: llm as LLM,
    messages: CHAT,
    memory,
    memorySections: SECTIONS,
  });
}

describe.each(PROGRAMS)("the memory save through $program", ({ provider, model, start }) => {
  it("puts a new fact into memory and a new event into the ledger", async () => {
    const program = start(savesTheNewFacts);

    const outcome = await saveMemory(llmThrough(program, provider, model));

    expect
      .soft(program.runs)
      .toMatchObject([
        { caller: "flush", offered: ["memory_write", "ledger_append"], notOffered: [] },
      ]);
    expect.soft(outcome).toMatchObject({ writes: 1, ledgerAppends: 1 });
    expect.soft(memory.readSection(SECTION) ?? "").toContain(FACT);
    expect.soft(memory.readEventsRaw()).toContain(EVENT);
  });

  it("does not tell the AI that it has no tools", async () => {
    const program = start(savesTheNewFacts);

    await saveMemory(llmThrough(program, provider, model));

    expect(program.runs[0]?.instructions).toContain("Use the memory_write tool");
    expect(program.runs[0]?.instructions).not.toContain("You have no tools");
  });

  it("is done when the AI saves and then ends without a word", async () => {
    const program = start((request) => ({ ...savesTheNewFacts(request), text: "" }));

    const outcome = await saveMemory(llmThrough(program, provider, model));

    expect(outcome).toMatchObject({ writes: 1, ledgerAppends: 1 });
  });

  it("is done when the AI has its tools and finds nothing new", async () => {
    const program = start(() => ({ text: "Nothing new." }));

    const outcome = await saveMemory(llmThrough(program, provider, model));

    expect(outcome).toMatchObject({ writes: 0, ledgerAppends: 0 });
  });

  it("can save when the same request carries the caller name of a chat reply", async () => {
    const program = start(savesTheNewFacts);
    const llm = llmThrough(program, provider, model);

    const outcome = await saveMemory({
      generate: (opts: GenerateOpts) => llm.generate({ ...opts, caller: "chat" }),
    });

    expect(outcome).toMatchObject({ writes: 1, ledgerAppends: 1 });
    expect(memory.readSection(SECTION) ?? "").toContain(FACT);
    expect(memory.readEventsRaw()).toContain(EVENT);
  });

  describe("with notes that are too long to show in full", () => {
    const savesOnlyTheAllergy: ProgramModel = () => ({
      calls: [{ name: "memory_write", input: { section: SECTION, content: FACT } }],
      text: "Saved.",
    });

    async function saveWithTheCutAt(text: string): Promise<string> {
      cutTheShownTextAt(memory, text);
      const program = start(savesOnlyTheAllergy);
      await saveMemory(llmThrough(program, provider, model));
      return program.runs[0]?.prompt ?? "";
    }

    beforeEach(() => {
      memory.writeSection(FILLER, "");
      memory.writeSection(SECTION, MEDICINES.join("\n"));
    });

    it("says in the notes where lines are left out, and tells the program what that line means", async () => {
      await saveWithTheCutAt(LAST_MEDICINE);

      expect(linesStoredIn(memory, SECTION)).toEqual([
        FACT,
        "### Earlier notes",
        "Must not take:",
        GAP_LINE,
        ...MEDICINES.slice(-6),
      ]);

      const prompt = await saveWithTheCutAt(LAST_MEDICINE);

      expect(prompt).toContain(`Must not take:\n${GAP_LINE}\n`);
      expect(prompt).toContain(
        `The line "${GAP_LINE}" means that the name above it may not belong to the notes below it`,
      );
    });

    it("keeps a section that was not shown, and tells the program to send only what is new", async () => {
      const prompt = await saveWithTheCutAt(`## ${SECTION}`);

      expect(prompt).not.toContain(LAST_MEDICINE);
      expect(prompt).toContain(`- Not shown at all: ${SECTION}. A save is added on top`);
      expect(linesStoredIn(memory, SECTION)).toEqual([
        expect.stringMatching(/^### Added \d{4}-\d{2}-\d{2}$/u),
        FACT,
        "### Earlier notes",
        ...MEDICINES,
      ]);
    });
  });
});
