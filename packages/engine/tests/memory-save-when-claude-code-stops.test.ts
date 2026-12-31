import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { ChatMemoryFlusher } from "../src/agent/chat-memory-flusher.js";
import { runMemoryFlush } from "../src/agent/memory-flush.js";
import type { LLM } from "../src/llm.js";
import type { MemorySectionSpec } from "../src/sport.js";
import {
  claudeProgram,
  type OfferedToolsProgram,
  type ProgramReply,
} from "./helpers/offered-tools-programs.js";

const ALLERGY = "- Allergic to ibuprofen (athlete, 1998-03-02)";
const GOAL = "- Wants to finish a 200 km ride in June (athlete, 1998-03-02)";
const KNEE = { date: "1998-03-02", kind: "illness", text: "Left knee pain after the long ride" };
const SECTIONS: readonly MemorySectionSpec[] = [
  { name: "medical-history", description: "Allergies and medication" },
  { name: "goals", description: "Athlete goals" },
];
const CHAT: ModelMessage[] = [
  { role: "user", content: "I am allergic to ibuprofen, and I want to ride 200 km in June." },
  { role: "assistant", content: "Noted. How is the knee?" },
];

const savesKnee = { name: "ledger_append", input: KNEE };
const savesAllergy = {
  name: "memory_write",
  input: { section: "medical-history", content: ALLERGY },
};
const savesGoal = { name: "memory_write", input: { section: "goals", content: GOAL } };
const savesAll: ProgramReply = { calls: [savesKnee, savesAllergy, savesGoal], text: "Saved." };

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-save-stops-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function programThatRuns(...replies: readonly ProgramReply[]): OfferedToolsProgram {
  const left = [...replies];
  return claudeProgram(() => left.shift() ?? { text: "Nothing new." });
}

const llmThrough = (program: OfferedToolsProgram): LLM =>
  ({
    generate: (options) =>
      program.transport.generate({ provider: "claude-cli", model: "haiku", options }),
  }) as Pick<LLM, "generate"> as LLM;

const kneeEvents = (): number => memory.readEventsRaw().split(KNEE.text).length - 1;

describe("the memory save, when Claude Code stops in the middle", () => {
  it("starts Claude Code once more when nothing was saved yet, and loses no fact", async () => {
    const program = programThatRuns({ text: "", diesAfterItsCalls: true }, savesAll);

    const outcome = await runMemoryFlush({
      llm: llmThrough(program),
      messages: CHAT,
      memory,
      memorySections: SECTIONS,
    });

    expect(program.runs).toHaveLength(2);
    expect(outcome).toMatchObject({ writes: 2, ledgerAppends: 1 });
    expect(memory.readSection("medical-history")).toContain(ALLERGY);
    expect(memory.readSection("goals")).toContain(GOAL);
  });

  it("does not start it again after the first save, and the save is not done", async () => {
    const stops = { calls: [savesKnee, savesAllergy], text: "", diesAfterItsCalls: true };
    const program = programThatRuns(stops, savesAll);

    const save = runMemoryFlush({
      llm: llmThrough(program),
      messages: CHAT,
      memory,
      memorySections: SECTIONS,
    });

    await expect(save).rejects.toMatchObject({ name: "NetworkError" });
    expect(program.runs).toHaveLength(1);
    expect(kneeEvents()).toBe(1);
    expect(memory.readSection("medical-history")).toContain(ALLERGY);
  });

  it("saves the fact that was still to come with the next try, in a chat outside Desktop", async () => {
    const stops = { calls: [savesKnee, savesAllergy], text: "", diesAfterItsCalls: true };
    const program = programThatRuns(stops, savesAll);
    const quiet = () => undefined;
    const flusher = new ChatMemoryFlusher({
      llm: llmThrough(program),
      memory,
      memorySections: SECTIONS,
      tz: "UTC",
      log: { debug: quiet, info: quiet, warn: quiet, error: quiet },
    });

    await flusher.flushNewMessages("terminal", CHAT, "trim");

    expect(memory.readSection("goals")).toContain(GOAL);
    expect(kneeEvents()).toBe(1);
  });
});
