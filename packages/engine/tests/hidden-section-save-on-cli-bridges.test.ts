import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolSet } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { createMemoryTools } from "../src/sport/memory-tools.js";
import {
  replyThroughClaudeCli,
  replyThroughCodexApp,
  type ScriptedCall,
  type ScriptedReply,
} from "./helpers/scripted-cli-programs.js";

const HISTORY = "cycling-history";
const KNEE = "- Left knee hurts above 90 rpm";
const BACK = "- Lower back hurts on long climbs";
const SORES = "- Saddle sores after four hours";
const SAVED = '{"saved":true}';
const ADDED = "Your text now stands above it";

type Program = (reply: ScriptedReply) => Promise<string>;
type Message = readonly ScriptedCall[] | "session is shortened";

const PROGRAMS: readonly { readonly program: string; readonly run: Program }[] = [
  { program: "the Claude CLI", run: (reply) => replyThroughClaudeCli(reply) },
  { program: "the Codex app", run: (reply) => replyThroughCodexApp(reply) },
  { program: "Codex 0.131", run: (reply) => replyThroughCodexApp(reply, "0.131.0") },
];

const PROGRAMS_WITHOUT_A_REPORT: typeof PROGRAMS = [
  {
    program: "the Claude CLI without hooks",
    run: (reply) => replyThroughClaudeCli(reply, "are-off"),
  },
  { program: "Codex 0.130", run: (reply) => replyThroughCodexApp(reply, "0.130.0") },
  { program: "Codex of an unknown version", run: (reply) => replyThroughCodexApp(reply, "dev") },
];

const read: ScriptedCall = { name: "memory_read", input: {} };
const save = (content: string, section = HISTORY): ScriptedCall => ({
  name: "memory_write",
  input: { type: "memory", section, content },
});

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hidden-section-bridge-"));
  memory = new Memory(root);
  memory.writeSection(HISTORY, KNEE);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const stored = (): string => memory.readSection(HISTORY) ?? "";

async function reply(
  run: Program,
  script: readonly Message[],
  context: object = {},
): Promise<string[]> {
  const { memory_read, memory_write } = createMemoryTools(memory, [
    { name: HISTORY, description: "Cycling injuries", inject: false },
    { name: "person", description: "Name and weight", inject: true },
  ]);
  const left = [...script];
  const answers: string[] = [];
  const text = await run({
    tools: { memory_read, memory_write } as ToolSet,
    messages: [{ role: "user", content: "My lower back hurts." }],
    context,
    model: {
      sessionIsShortened: () => left[0] === "session is shortened" && left.shift() !== undefined,
      write: () => (left.shift() as readonly ScriptedCall[] | undefined) ?? [],
      read: (_call, answer) => void answers.push(answer),
    },
  });
  expect(text).toBe("Done.");
  return answers;
}

describe.each(PROGRAMS)("a save to a hidden memory section through $program", ({ run }) => {
  it("is refused when the read was written in the same message", async () => {
    const [, answer] = await reply(run, [[read, save(BACK)]]);

    expect(answer).toContain(KNEE);
    expect(stored()).toContain(KNEE);
  });

  it("is refused once when two saves were written in the same message, and the second is added on top", async () => {
    const answers = await reply(run, [[save(BACK), save(SORES)]]);

    expect(answers).toEqual([expect.stringContaining(KNEE), expect.stringContaining(ADDED)]);
    expect(stored()).toMatch(new RegExp(`${SORES}\n### Earlier notes\n${KNEE}`, "u"));
  });

  it("keeps the first of two saves to an empty section in one message", async () => {
    memory.writeSection(HISTORY, "");

    const answers = await reply(run, [[save(KNEE), save(BACK)]]);

    expect(answers).toEqual([SAVED, expect.stringContaining(KNEE)]);
    expect(stored()).toContain(KNEE);
  });

  it("is refused with the current text after the program shortened its session", async () => {
    const [, answer] = await reply(run, [[read], "session is shortened", [save(BACK)]]);

    expect(answer).toContain(KNEE);
    expect(stored()).toContain(KNEE);
  });

  it("goes through again after a refusal that followed a shortened session", async () => {
    const answers = await reply(run, [
      [read],
      "session is shortened",
      [save(BACK)],
      [save(`${KNEE}\n${BACK}`)],
    ]);

    expect(answers.at(-1)).toBe(SAVED);
    expect(stored()).toContain(`${KNEE}\n${BACK}`);
  });

  it("is refused with the old text, and the save in the next message replaces the section", async () => {
    const answers = await reply(run, [[save(BACK)], [save(`${KNEE}\n${BACK}`)]]);

    expect(answers).toEqual([expect.stringContaining(KNEE), SAVED]);
    expect(stored()).toContain(BACK);
  });

  it("goes through at once when the section is empty", async () => {
    memory.writeSection(HISTORY, "");

    expect(await reply(run, [[save(KNEE)]])).toEqual([SAVED]);

    expect(stored()).toContain(KNEE);
  });

  it("takes out a healed injury in the message after a read", async () => {
    memory.writeSection(HISTORY, `${KNEE}\n${BACK}`);

    const answers = await reply(run, [[read], [save(BACK)]]);

    expect(answers).toEqual([expect.stringContaining(KNEE), SAVED]);
    expect(stored()).not.toContain(KNEE);
  });

  it("takes out a healed injury in the same reply when the first save was refused", async () => {
    memory.writeSection(HISTORY, `${KNEE}\n${BACK}`);

    const answers = await reply(run, [[save("- Knee has healed")], [save(BACK)]]);

    expect(answers).toEqual([expect.stringContaining(KNEE), SAVED]);
    expect(stored()).not.toContain(KNEE);
  });

  it("does not count a read of a call that failed and started again", async () => {
    const context = {};
    await reply(run, [[read]], context);

    expect(await reply(run, [[save(BACK)]], context)).toEqual([expect.stringContaining(KNEE)]);

    expect(stored()).toContain(KNEE);
  });

  it("does not take the answer of another save for the text that a failed call was shown", async () => {
    memory.writeSection("person", "- 74 kg");
    const context = {};
    await reply(run, [[save(BACK)]], context);

    const answers = await reply(run, [[save("- 75 kg", "person")], [save(BACK)]], context);

    expect(answers).toEqual([SAVED, expect.stringContaining(ADDED)]);
    expect(stored()).toMatch(new RegExp(`${BACK}\n### Earlier notes\n${KNEE}`, "u"));
  });
});

describe.each(PROGRAMS_WITHOUT_A_REPORT)(
  "a save to a hidden memory section through $program, which does not report the end of a message",
  ({ run }) => {
    it("is refused when the read was written in the same message", async () => {
      const [, answer] = await reply(run, [[read, save(BACK)]]);

      expect(answer).toContain(KNEE);
      expect(stored()).toContain(KNEE);
    });

    it("saves a new fact when every old line stays, right after a refusal", async () => {
      const answers = await reply(run, [[save(BACK)], [save(`${KNEE}\n${BACK}`)]]);

      expect(answers).toEqual([expect.stringContaining(KNEE), SAVED]);
      expect(stored()).toContain(`${KNEE}\n${BACK}`);
    });

    it("does not take out an old line, and adds the correction above it after one refusal", async () => {
      const answers = await reply(run, [[read], [save(BACK)], [save(BACK)]]);

      expect(answers.slice(1)).toEqual([
        expect.stringContaining(KNEE),
        expect.stringContaining(ADDED),
      ]);
      expect(stored()).toMatch(new RegExp(`${BACK}\n### Earlier notes\n${KNEE}`, "u"));
    });
  },
);

describe("a hook of the Claude CLI that goes wrong", () => {
  it.each(["answer-is-lost", "fail"] as const)("does not hold up the reply: %s", async (hooks) => {
    const run: Program = (scripted) => replyThroughClaudeCli(scripted, hooks);

    const answers = await reply(run, [
      [read, save(BACK)],
      "session is shortened",
      [save(`${KNEE}\n${BACK}`)],
    ]);

    expect(answers.at(-1)).toBe(SAVED);
    expect(stored()).toContain(`${KNEE}\n${BACK}`);
  });
});
