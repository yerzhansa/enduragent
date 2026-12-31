import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { createClaudeCliSessionPool } from "../src/agent/claude-cli/session-pool.js";
import { runMemoryFlush } from "../src/agent/memory-flush.js";
import type { GenerateOpts } from "../src/llm-types.js";
import type { LLM } from "../src/llm.js";
import { claudeProgram } from "./helpers/offered-tools-programs.js";

const FIRST: ModelMessage = { role: "user", content: "How is my week?" };
const ANSWER: ModelMessage = { role: "assistant", content: "Steady." };
const SECOND: ModelMessage = { role: "user", content: "And tomorrow?" };

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-save-session-"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

it("a memory save between two chat replies leaves the chat session of Claude Code alone", async () => {
  const pool = createClaudeCliSessionPool({
    config: { enabled: true, cursorStorePath: join(root, "sessions.json") },
    baseEnv: {},
  });
  const program = claudeProgram(() => ({ text: "Steady." }), { pool });
  const generate = (options: GenerateOpts) =>
    program.transport.generate({ provider: "claude-cli", model: "haiku", options });
  const chat = (messages: ModelMessage[]) =>
    generate({ caller: "chat", cacheKey: "chat-1", messages });

  await chat([FIRST]);
  await runMemoryFlush({
    llm: { generate } as Pick<LLM, "generate"> as LLM,
    messages: [FIRST, ANSWER],
    memory: new Memory(root),
    memorySections: [{ name: "goals", description: "Athlete goals" }],
  });
  await chat([FIRST, ANSWER, SECOND]);
  await pool.dispose();

  expect(
    program.runs.map(({ caller, resumed, keepsSession }) => ({ caller, resumed, keepsSession })),
  ).toEqual([
    { caller: "chat", resumed: false, keepsSession: true },
    { caller: "flush", resumed: false, keepsSession: false },
    { caller: "chat", resumed: true, keepsSession: true },
  ]);
  expect(program.runs.at(-1)?.prompt).toBe(SECOND.content);
});
