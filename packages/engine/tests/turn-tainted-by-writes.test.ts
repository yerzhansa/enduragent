import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { TurnEvent } from "@enduragent/coach-contract";
import { tool, zodSchema } from "ai";
import { z } from "zod";
import type { Sport } from "../src/sport.js";
import type { TranscriptCompletedTurnInput } from "../src/host-ports.js";

const NOTE_SAVED = "The coach saved a note, but your message got no answer.";

let tempHome: string;
let origHome: string | undefined;
let dataDir: string;
const transcriptTurns: TranscriptCompletedTurnInput[] = [];
const interruptedTurns: TranscriptCompletedTurnInput[] = [];

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "cc-taint-"));
  origHome = process.env.HOME;
  process.env.HOME = tempHome;
  dataDir = join(tempHome, ".cycling-coach");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  transcriptTurns.length = 0;
  interruptedTurns.length = 0;
  vi.resetModules();
});

afterEach(() => {
  process.env.HOME = origHome;
  rmSync(tempHome, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function mkAssistant(opts: {
  text?: string;
  toolCall?: { id: string; name: string; arguments: Record<string, unknown> };
  stopReason?: "stop" | "toolUse";
}) {
  return {
    text: opts.toolCall ? "" : (opts.text ?? ""),
    toolCalls: opts.toolCall
      ? [{ id: opts.toolCall.id, name: opts.toolCall.name, arguments: opts.toolCall.arguments }]
      : [],
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
    },
    stopReason: opts.stopReason ?? "stop",
  };
}

function agentPorts() {
  return {
    ...baseAgentConfig(dataDir),
    transcriptWriter: {
      appendCompletedTurn: (turn: TranscriptCompletedTurnInput) => {
        transcriptTurns.push(turn);
      },
      appendInterruptedTurn: (turn: TranscriptCompletedTurnInput) => {
        interruptedTurns.push(turn);
      },
    },
  };
}

const savesAPlan: Sport = {
  ...(cyclingSport as unknown as Sport),
  tools: (ports) => [
    ...cyclingSport.tools(ports as never).filter(({ name }) => name !== "plan_save"),
    {
      name: "plan_save",
      description: "Save the plan.",
      inputSchema: z.object({}),
      tool: tool({
        inputSchema: zodSchema(z.object({})),
        execute: async () => ({ saved: true }),
      }),
    },
  ],
};

async function setupAgent(
  complete: ReturnType<typeof vi.fn>,
  sport = cyclingSport as unknown as Sport,
) {
  vi.doMock("../src/agent/codex/responses.js", () => ({
    codexResponses: complete,
  }));

  const { CoachAgent } = await import("../src/agent/coach-agent.js");
  return new CoachAgent(sport, agentPorts());
}

const FLUSH_MARKER = "reviewing a conversation to extract and save important athlete";

function dailyMemoryText(): string {
  const memoryDir = join(dataDir, "memory");
  return readdirSync(memoryDir)
    .filter((name) => name.endsWith(".md") && name !== "MEMORY.md")
    .map((name) => readFileSync(join(memoryDir, name), "utf-8"))
    .join("\n");
}

describe("a failure after a saved note", () => {
  it("a write on a non-final step then a brownout refuses without replaying the write", async () => {
    let mainTurns = 0;
    const note = "slept badly before the threshold ride";
    const complete = vi.fn(async (params: { system?: string }) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant({ text: "facts noted" });
      if (sys.length === 0) return mkAssistant({ text: "summary" });
      mainTurns++;
      const ctx = params as { messages?: { role: string }[] };
      const hasToolResult = (ctx.messages ?? []).some((m) => m.role === "tool");
      if (mainTurns === 1 && !hasToolResult) {
        return mkAssistant({
          toolCall: {
            id: "call-1",
            name: "memory_write",
            arguments: { type: "daily", content: note },
          },
          stopReason: "toolUse",
        });
      }
      throw new Error("You have hit your rate limit. Try again later.");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);

    const events: TurnEvent[] = [];
    const chat = agent.chat("taint", "remember that I slept badly", undefined, (event) =>
      events.push(event),
    );

    await expect(chat).rejects.toThrow("rate limit");
    expect(events.filter(({ type }) => type === "error")).toMatchObject([
      { kind: "rate_limit", athleteMessage: NOTE_SAVED },
    ]);
    expect(mainTurns).toBe(2);
    expect((dailyMemoryText().match(new RegExp(note, "g")) ?? []).length).toBe(1);
    expect(transcriptTurns).toEqual([]);
    expect(interruptedTurns).toMatchObject([
      { chatId: "taint", athleteText: "remember that I slept badly", coachText: "" },
    ]);
  });

  it("a saved note next to a bigger change keeps the sentence of that change", async () => {
    const steps = [
      { id: "call-1", name: "memory_write", arguments: { type: "daily", content: "Slept badly" } },
      { id: "call-2", name: "plan_save", arguments: {} },
    ];
    let calls = 0;
    const complete = vi.fn(async () => {
      const toolCall = steps[calls++];
      if (toolCall === undefined) throw new Error("The service is down.");
      return mkAssistant({ toolCall, stopReason: "toolUse" });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete, savesAPlan);
    const events: TurnEvent[] = [];

    const reply = await agent.chat("both", "Save my plan.", undefined, (event) =>
      events.push(event),
    );

    expect(reply).toContain("I made a change to your calendar");
    expect(JSON.stringify(events)).not.toContain(NOTE_SAVED);
    expect(transcriptTurns).toMatchObject([{ chatId: "both", coachText: reply }]);
    expect(interruptedTurns).toEqual([]);
  });

  it("a memory write then timeout refuses without replaying the memory append", async () => {
    let mainTurns = 0;
    const note = "felt unusually fresh after breakfast";
    const complete = vi.fn(async (params: { system?: string }) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant({ text: "facts noted" });
      if (sys.length === 0) return mkAssistant({ text: "summary" });
      mainTurns++;
      const ctx = params as { messages?: { role: string }[] };
      const hasToolResult = (ctx.messages ?? []).some((m) => m.role === "tool");
      if (mainTurns === 1 && !hasToolResult) {
        return mkAssistant({
          toolCall: {
            id: "call-memory",
            name: "memory_write",
            arguments: { type: "daily", content: note },
          },
          stopReason: "toolUse",
        });
      }
      const err = new Error("deadline exceeded");
      err.name = "TimeoutError";
      throw err;
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);

    await expect(agent.chat("taint-memory", "remember that breakfast helped")).rejects.toThrow(
      "deadline exceeded",
    );
    expect(mainTurns).toBe(2);
    expect((dailyMemoryText().match(new RegExp(note, "g")) ?? []).length).toBe(1);
  });

  it("a plan-skeleton build then a timeout retries normally without saving a plan", async () => {
    let mainTurns = 0;
    const complete = vi.fn(async (params: { system?: string }) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant({ text: "facts noted" });
      if (sys.length === 0) return mkAssistant({ text: "summary" });
      mainTurns++;
      const ctx = params as { messages?: { role: string }[] };
      const hasToolResult = (ctx.messages ?? []).some((m) => m.role === "tool");
      if (mainTurns === 1 && !hasToolResult) {
        return mkAssistant({
          toolCall: {
            id: "call-plan",
            name: "build_plan_skeleton",
            arguments: {
              experienceLevel: "intermediate",
              ftpWatts: 250,
              volumeTier: "medium",
              scheduleType: "flexible",
              goalType: "general",
              generalGoal: "build aerobic base",
            },
          },
          stopReason: "toolUse",
        });
      }
      if (mainTurns === 2) {
        const err = new Error("deadline exceeded");
        err.name = "TimeoutError";
        throw err;
      }
      return mkAssistant({ text: "recovered after retry" });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);

    const result = await agent.chat("taint-plan", "build me a training plan");

    expect(result).toBe("recovered after retry");
    expect(mainTurns).toBe(3);
    const journal = join(dataDir, "memory", "MEMORY.history.jsonl");
    const planSaves = (existsSync(journal) ? readFileSync(journal, "utf-8") : "")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as { op?: string })
      .filter((entry) => entry.op === "save-plan");
    expect(planSaves.length).toBe(0);
  });

  it("keeps write taint scoped when different chats run concurrently", async () => {
    const note = "freshness note scoped to the first chat";
    let firstMainCalls = 0;
    let secondMainCalls = 0;
    let releaseFirstAfterWrite = () => {};
    const firstAfterWrite = new Promise<void>((resolve) => {
      releaseFirstAfterWrite = resolve;
    });
    let markFirstPostWrite = () => {};
    const firstPostWrite = new Promise<void>((resolve) => {
      markFirstPostWrite = resolve;
    });
    const complete = vi.fn(
      async (params: { system?: string; messages?: { role: string; content?: unknown }[] }) => {
        const sys = params.system ?? "";
        if (sys.includes(FLUSH_MARKER)) return mkAssistant({ text: "facts noted" });
        if (sys.length === 0) return mkAssistant({ text: "summary" });

        const messages = params.messages ?? [];
        const transcript = JSON.stringify(messages);
        const hasToolResult = messages.some((m) => m.role === "tool");
        if (transcript.includes("first memory note")) {
          firstMainCalls++;
          if (!hasToolResult) {
            return mkAssistant({
              toolCall: {
                id: "call-concurrent-memory",
                name: "memory_write",
                arguments: { type: "daily", content: note },
              },
              stopReason: "toolUse",
            });
          }
          markFirstPostWrite();
          await firstAfterWrite;
          const err = new Error("deadline exceeded");
          err.name = "TimeoutError";
          throw err;
        }

        if (transcript.includes("second normal turn")) {
          secondMainCalls++;
          return mkAssistant({ text: "second ok" });
        }

        throw new Error(`unexpected messages: ${transcript}`);
      },
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);

    const firstResult = expect(
      agent.chat("taint-concurrent-a", "first memory note"),
    ).rejects.toThrow("deadline exceeded");
    await firstPostWrite;
    const secondResult = await agent.chat("taint-concurrent-b", "second normal turn");
    releaseFirstAfterWrite();

    expect(secondResult).toBe("second ok");
    await firstResult;
    expect(firstMainCalls).toBe(2);
    expect(secondMainCalls).toBe(1);
    expect((dailyMemoryText().match(new RegExp(note, "g")) ?? []).length).toBe(1);
  });

  it("a no-write brownout still retries normally and the guard does not over-fire", async () => {
    let mainTurns = 0;
    const complete = vi.fn(async (params: { system?: string }) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant({ text: "facts noted" });
      if (sys.length === 0) return mkAssistant({ text: "summary" });
      mainTurns++;
      if (mainTurns === 1) throw new Error("You have hit your rate limit. Try again later.");
      return mkAssistant({ text: "recovered after retry" });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    const agent = await setupAgent(complete);

    const chatPromise = agent.chat("nowrite", "hello");
    await vi.advanceTimersByTimeAsync(60_000);
    const result = await chatPromise;
    vi.useRealTimers();

    expect(result).toBe("recovered after retry");
    expect(mainTurns).toBe(2);
  });

  it("an errored (uncommitted) write does not taint and the loop still retries", async () => {
    let mainTurns = 0;
    let writeResult = "";
    const complete = vi.fn(async (params: { system?: string }) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant({ text: "facts noted" });
      if (sys.length === 0) return mkAssistant({ text: "summary" });
      mainTurns++;
      if (mainTurns === 1) {
        return mkAssistant({
          toolCall: {
            id: "call-bad",
            name: "memory_write",
            arguments: { type: "memory", content: "no section named" },
          },
          stopReason: "toolUse",
        });
      }
      if (mainTurns === 2) {
        writeResult = JSON.stringify(params);
        throw new Error("You have hit your rate limit. Try again later.");
      }
      return mkAssistant({ text: "recovered, nothing saved" });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    const agent = await setupAgent(complete);

    const chatPromise = agent.chat("errwrite", "remember this");
    await vi.advanceTimersByTimeAsync(60_000);
    const result = await chatPromise;
    vi.useRealTimers();

    expect(writeResult).toContain("section_required");
    expect(result).toBe("recovered, nothing saved");
    expect(mainTurns).toBe(3);
  });
});
