import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { Sport } from "../src/sport.js";
import type { TranscriptCompletedTurnInput } from "../src/host-ports.js";
import { TAINTED_BY_WRITES_MESSAGE as TAINTED_BY_WRITES_DESCRIPTOR } from "../src/agent/coach-agent-copy.js";

const english = await createPhrasebook({ tag: "en", locale: "en-GB" });
const TAINTED_BY_WRITES_MESSAGE = english.say(TAINTED_BY_WRITES_DESCRIPTOR);

let tempHome: string;
let origHome: string | undefined;
let dataDir: string;
const transcriptTurns: TranscriptCompletedTurnInput[] = [];

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "cc-taint-"));
  origHome = process.env.HOME;
  process.env.HOME = tempHome;
  dataDir = join(tempHome, ".cycling-coach");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  transcriptTurns.length = 0;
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
    },
  };
}

async function setupAgent(complete: ReturnType<typeof vi.fn>) {
  vi.doMock("../src/agent/codex/responses.js", () => ({
    codexResponses: complete,
  }));
  vi.doMock("../src/agent/codex/oauth.js", () => ({
    refreshCodexToken: vi.fn(),
    loginCodex: vi.fn(),
  }));
  vi.doMock("../src/auth/profiles.js", () => ({
    getFreshToken: vi.fn(async () => "token"),
    loadProfile: vi.fn(),
    saveProfile: vi.fn(),
    RefreshTokenReusedError: class extends Error {},
  }));

  const { CoachAgent } = await import("../src/agent/coach-agent.js");
  return new CoachAgent(cyclingSport as unknown as Sport, agentPorts());
}

const FLUSH_MARKER = "reviewing a conversation to extract and save important athlete";

function dailyMemoryText(): string {
  const memoryDir = join(dataDir, "memory");
  return readdirSync(memoryDir)
    .filter((name) => name.endsWith(".md") && name !== "MEMORY.md")
    .map((name) => readFileSync(join(memoryDir, name), "utf-8"))
    .join("\n");
}

describe("tainted-by-writes refusal", () => {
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

    const result = await agent.chat("taint", "remember that I slept badly");

    expect(result).toBe(TAINTED_BY_WRITES_MESSAGE);
    expect(mainTurns).toBe(2);
    expect((dailyMemoryText().match(new RegExp(note, "g")) ?? []).length).toBe(1);
    expect(transcriptTurns).toHaveLength(1);
    expect(transcriptTurns[0]).toMatchObject({
      chatId: "taint",
      athleteText: "remember that I slept badly",
      coachText: TAINTED_BY_WRITES_MESSAGE,
    });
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

    const result = await agent.chat("taint-memory", "remember that breakfast helped");

    expect(result).toBe(TAINTED_BY_WRITES_MESSAGE);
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
    expect(result).not.toBe(TAINTED_BY_WRITES_MESSAGE);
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

    const firstResultPromise = agent.chat("taint-concurrent-a", "first memory note");
    await firstPostWrite;
    const secondResult = await agent.chat("taint-concurrent-b", "second normal turn");
    releaseFirstAfterWrite();
    const firstResult = await firstResultPromise;

    expect(secondResult).toBe("second ok");
    expect(firstResult).toBe(TAINTED_BY_WRITES_MESSAGE);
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
    expect(result).not.toBe(TAINTED_BY_WRITES_MESSAGE);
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
