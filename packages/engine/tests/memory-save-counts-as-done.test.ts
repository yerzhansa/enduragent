import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { ChatMemoryFlusher } from "../src/agent/chat-memory-flusher.js";
import { withSessionLock } from "../src/agent/session-lock.js";
import type { LLM } from "../src/llm.js";
import type { MemorySectionSpec } from "../src/sport.js";
import {
  claudeProgram,
  codexProgram,
  type OfferedToolsProgram,
  type ProgramModel,
} from "./helpers/offered-tools-programs.js";

const CHAT_ID = "terminal";
const TURN_ID = "turn-1";
const DONE_WITHOUT_THE_FACT = "the save counts as done, but the fact is not in memory";
const SECTION = "medical-history";
const FACT = "- Allergic to ibuprofen (athlete, 1998-03-02)";
const SECTIONS: readonly MemorySectionSpec[] = [
  { name: SECTION, description: "Chronic conditions, allergies and medication" },
];
const HISTORY: ModelMessage[] = [
  { role: "user", content: "I am allergic to ibuprofen." },
  { role: "assistant", content: "Good to know." },
  { role: "user", content: "How was my week?" },
  { role: "assistant", content: "Steady. Keep it easy tomorrow." },
];

const savesTheFact: ProgramModel = () => ({
  calls: [{ name: "memory_write", input: { section: SECTION, content: FACT } }],
  text: "Saved.",
});

const PROGRAMS: readonly {
  readonly program: string;
  readonly start: (model: ProgramModel) => OfferedToolsProgram;
}[] = [
  { program: "Claude Code", start: (model) => claudeProgram(model) },
  { program: "the Codex app", start: codexProgram },
];

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-save-done-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function flusherThrough(program: OfferedToolsProgram): ChatMemoryFlusher {
  const llm = {
    generate: (options) =>
      program.transport.generate({ provider: "claude-cli", model: "haiku", options }),
  } as Pick<LLM, "generate"> as LLM;
  const quiet = () => undefined;
  return new ChatMemoryFlusher({
    llm,
    memory,
    memorySections: SECTIONS,
    tz: "UTC",
    log: { debug: quiet, info: quiet, warn: quiet, error: quiet },
  });
}

const factIsInMemory = (): boolean => (memory.readSection(SECTION) ?? "").includes(FACT);

describe.each(PROGRAMS)("a memory save through $program", ({ start }) => {
  it("counts as done only when the fact is in memory, before a chat is shortened", async () => {
    const flusher = flusherThrough(start(savesTheFact));

    await flusher
      .flushNewMessages(CHAT_ID, HISTORY, "trim", { turnId: TURN_ID })
      .catch(() => undefined);

    const countsAsDone = flusher.unflushedMessages(CHAT_ID, HISTORY).length === 0;
    expect(countsAsDone && !factIsInMemory(), DONE_WITHOUT_THE_FACT).toBe(false);
  });

  it("marks the archive of a chat that started over as saved only when the fact is in memory", async () => {
    const program = start(savesTheFact);
    const flusher = flusherThrough(program);
    const markResetArchiveFlushed = vi.fn();

    flusher.recoverResetArchive(CHAT_ID, TURN_ID, {
      loadUnflushedResetArchive: () => ({ archiveRef: "archive-1", messages: HISTORY }),
      markResetArchiveFlushed,
    });
    await withSessionLock(CHAT_ID, async () => undefined);

    expect(program.runs.map(({ caller }) => caller)).toContain("flush");
    const countsAsDone = markResetArchiveFlushed.mock.calls.length > 0;
    expect(countsAsDone && !factIsInMemory(), DONE_WITHOUT_THE_FACT).toBe(false);
  });
});
