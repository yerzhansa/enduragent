import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolSet } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { buildCoachToolDefinitions } from "../src/agent/claude-cli/bridge.js";
import { buildCoachMcpToolDefinitions } from "../src/agent/codex-agent/mcp-endpoint.js";
import { createMemoryTools } from "../src/sport/memory-tools.js";

const HISTORY = "cycling-history";
const KNEE = "- Left knee hurts above 90 rpm";
const BACK = "- Lower back hurts on long climbs";
const MESSAGES = [{ role: "user" as const, content: "My lower back hurts." }];

type CallTool = (name: string, input: Record<string, unknown>) => Promise<unknown>;

const BRIDGES: readonly { readonly bridge: string; open(tools: ToolSet, ctx: object): CallTool }[] =
  [
    {
      bridge: "claude-cli",
      open: (tools, context) => {
        const definitions = buildCoachToolDefinitions(tools, { messages: MESSAGES, context });
        return async (name, input) =>
          (await definitions.find((tool) => tool.name === name)?.handler(input, undefined))
            ?.content[0]?.text;
      },
    },
    {
      bridge: "codex-agent",
      open: (tools, ctx) => {
        const definitions = buildCoachMcpToolDefinitions({ tools, messages: MESSAGES, ctx });
        return async (name, input) =>
          (await definitions.find((tool) => tool.name === name)?.execute(input))?.content[0]?.text;
      },
    },
  ];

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

describe.each(BRIDGES)("a save to a hidden memory section through $bridge", ({ open }) => {
  const reply = (context: object = {}): CallTool => {
    const { memory_read, memory_write } = createMemoryTools(memory, [
      { name: HISTORY, description: "Cycling injuries", inject: false },
      { name: "person", description: "Name and weight", inject: true },
    ]);
    return open({ memory_read, memory_write } as ToolSet, context);
  };
  const save = (content: string) => ({ type: "memory", section: HISTORY, content });

  it("is refused with the old text, and the next save replaces the section", async () => {
    const call = reply();

    expect(await call("memory_write", save(BACK))).toContain(KNEE);
    expect(memory.readSection(HISTORY)).toContain(KNEE);
    expect(await call("memory_write", save(`${KNEE}\n${BACK}`))).toBe('{"saved":true}');

    expect(memory.readSection(HISTORY)).toContain(BACK);
  });

  it("replaces the section after a read in the same reply", async () => {
    const call = reply();

    expect(await call("memory_read", {})).toContain(KNEE);
    expect(await call("memory_write", save(BACK))).toBe('{"saved":true}');

    expect(memory.readSection(HISTORY)).not.toContain(KNEE);
  });

  it("does not count a read of a call that failed and started again", async () => {
    const context = {};
    await reply(context)("memory_read", {});

    expect(await reply(context)("memory_write", save(BACK))).toContain(KNEE);

    expect(memory.readSection(HISTORY)).toContain(KNEE);
  });

  it("does not take the answer of another save for the text that a failed call was shown", async () => {
    memory.writeSection("person", "- 74 kg");
    const context = {};
    expect(await reply(context)("memory_write", save(BACK))).toContain(KNEE);

    const startedAgain = reply(context);
    await startedAgain("memory_write", { type: "memory", section: "person", content: "- 75 kg" });

    expect(await startedAgain("memory_write", save(BACK))).toContain(KNEE);
    expect(memory.readSection(HISTORY)).toContain(KNEE);
  });
});
