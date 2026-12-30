import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  appendFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { withTestModelProfiles } from "./helpers/model-profiles.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { Sport } from "../src/sport.js";

const FLUSH_MARKER = "You are reviewing a conversation";
const COMPACTION_MARKER = "conversation-compaction summarizer";
const FIVE_SECTION_SUMMARY = [
  "## Athlete Profile",
  "- FTP 247W, 72kg",
  "## Training Status",
  "- Build phase",
  "## Coach Stance",
  "- Hold volume this week",
  "## Discussion Context",
  "- Goal review",
  "## Pending Questions",
  "- None outstanding",
].join("\n");

let tempHome: string;
let origHome: string | undefined;
let dataDir: string;

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "cc-flushdelta-"));
  origHome = process.env.HOME;
  process.env.HOME = tempHome;
  dataDir = join(tempHome, ".cycling-coach");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  vi.resetModules();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env.HOME = origHome;
  rmSync(tempHome, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Call = { system?: string; messages: unknown };

async function setupAgent(
  complete: ReturnType<typeof vi.fn>,
  contextWindowTokens: number,
  idleMinutes = 0,
) {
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
  const ports = baseAgentConfig(dataDir);
  return new CoachAgent(cyclingSport as unknown as Sport, {
    ...ports,
    config: withTestModelProfiles({
      ...ports.config,
      contextWindowTokens,
      session: { ...ports.config.session, idleMinutes },
    }),
  });
}

function mkAssistant(text: string) {
  return {
    text,
    toolCalls: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    stopReason: "stop" as const,
  };
}

function seedSession(chatId: string, lines: Array<{ role: string; content: string; ts: string }>) {
  const sessionsDir = join(dataDir, "sessions");
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(
    join(sessionsDir, `${chatId}.jsonl`),
    lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
    { encoding: "utf-8", mode: 0o600 },
  );
}

const FRESH_TS = new Date().toISOString();

function markedLines(prefix: string, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `${prefix}-${i} ` + "x".repeat(2_400),
    ts: FRESH_TS,
  }));
}

function growPastTheTrimLimit(chatId: string): void {
  appendFileSync(
    join(dataDir, "sessions", `${chatId}.jsonl`),
    markedLines("LATER", 30)
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(""),
  );
}

async function drain(chatId: string): Promise<void> {
  const { withSessionLock } = await import("../src/agent/session-lock.js");
  await withSessionLock(chatId, async () => {});
}

function isFlush(call: unknown[]): boolean {
  return String((call[0] as Call).system ?? "").includes(FLUSH_MARKER);
}

function isCompaction(call: unknown[]): boolean {
  return String((call[0] as Call).system ?? "").includes(COMPACTION_MARKER);
}

function flushCalls(complete: ReturnType<typeof vi.fn>): string[] {
  return complete.mock.calls
    .filter(isFlush)
    .map((call) => JSON.stringify((call[0] as Call).messages));
}

function routeByPrompt(reply: string) {
  return vi.fn(async (params: Call) => {
    const sys = params.system ?? "";
    if (sys.includes(FLUSH_MARKER)) return mkAssistant("facts noted");
    if (sys.includes(COMPACTION_MARKER)) return mkAssistant(FIVE_SECTION_SUMMARY);
    return mkAssistant(reply);
  });
}

describe("memory flush sends only what changed since the last successful flush", () => {
  it("the flush after a successful soft-threshold flush carries only the newer messages", async () => {
    const complete = routeByPrompt("main-reply");
    const agent = await setupAgent(complete, 80_000);
    seedSession("delta", markedLines("SOFT", 10));

    await agent.chat("delta", "hello");
    await drain("delta");
    expect(flushCalls(complete)).toHaveLength(1);
    expect(flushCalls(complete)[0]).toContain("SOFT-0 ");
    expect(flushCalls(complete)[0]).toContain("SOFT-9 ");

    growPastTheTrimLimit("delta");
    await agent.chat("delta", "next");
    const flushes = flushCalls(complete);
    expect(flushes).toHaveLength(2);
    expect(flushes[1]).not.toContain("SOFT-0 ");
    expect(flushes[1]).not.toContain("SOFT-9 ");
    expect(flushes[1]).toContain("hello");
    expect(flushes[1]).toContain("main-reply");
  });

  it("makes no flush call when nothing changed since the last successful flush", async () => {
    const complete = vi.fn(async (params: Call) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant("facts noted");
      throw new Error("model unavailable");
    });
    const agent = await setupAgent(complete, 120_000);
    seedSession("idle", markedLines("TRIM", 30));

    await expect(agent.chat("idle", "hello")).rejects.toThrow();
    await drain("idle");
    expect(flushCalls(complete)).toHaveLength(1);
    const compactions = complete.mock.calls.filter(isCompaction).length;
    expect(compactions).toBeGreaterThan(0);

    await expect(agent.chat("idle", "hello again")).rejects.toThrow();
    await drain("idle");
    expect(complete.mock.calls.filter(isCompaction).length).toBeGreaterThan(compactions);
    expect(flushCalls(complete)).toHaveLength(1);
  });

  it("a failed trim flush pays summarisation once and hands the pre-summary messages to the next flush", async () => {
    let flushAttempts = 0;
    const complete = vi.fn(async (params: Call) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) {
        flushAttempts++;
        if (flushAttempts <= 2) throw new Error("boom");
        return mkAssistant("facts noted");
      }
      if (sys.includes(COMPACTION_MARKER)) return mkAssistant(FIVE_SECTION_SUMMARY);
      return mkAssistant("trim-reply");
    });
    const agent = await setupAgent(complete, 120_000);
    seedSession("trim", markedLines("TRIM", 30));

    expect(await agent.chat("trim", "hello")).toBe("trim-reply");
    expect(complete.mock.calls.filter(isCompaction)).toHaveLength(1);
    const session = readFileSync(join(dataDir, "sessions", "trim.jsonl"), "utf-8");
    expect(session).toContain("## Coach Stance");
    expect(session).not.toContain("TRIM-0 ");
    expect(
      readdirSync(join(dataDir, "sessions")).filter((f) => f.startsWith("trim.jsonl.precompact.")),
    ).toHaveLength(1);

    expect(await agent.chat("trim", "again")).toBe("trim-reply");
    await drain("trim");
    expect(complete.mock.calls.filter(isCompaction)).toHaveLength(1);
    expect(flushCalls(complete).some((flush) => flush.includes("TRIM-0 "))).toBe(true);
    expect(flushCalls(complete).some((flush) => flush.includes("TRIM-29 "))).toBe(true);

    growPastTheTrimLimit("trim");
    await agent.chat("trim", "next");
    const lastFlush = flushCalls(complete).at(-1) ?? "";
    expect(lastFlush).not.toContain("TRIM-0 ");
    expect(lastFlush).not.toContain("TRIM-29 ");
    expect(lastFlush).toContain("hello");
    expect(lastFlush).toContain("again");
    expect(lastFlush).not.toContain("## Coach Stance");
  });

  it("a failed trim flush still reaches a new process through the precompact pending marker", async () => {
    const failing = vi.fn(async (params: Call) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) throw new Error("boom");
      if (sys.includes(COMPACTION_MARKER)) return mkAssistant(FIVE_SECTION_SUMMARY);
      return mkAssistant("trim-reply");
    });
    const first = await setupAgent(failing, 120_000);
    seedSession("trim-restart", markedLines("TRIM", 30));
    expect(await first.chat("trim-restart", "hello")).toBe("trim-reply");
    expect(
      readdirSync(join(dataDir, "sessions")).some((f) =>
        f.startsWith("trim-restart.jsonl.flush-pending.precompact."),
      ),
    ).toBe(true);

    vi.resetModules();
    const recovered = routeByPrompt("again-reply");
    const second = await setupAgent(recovered, 120_000);
    expect(await second.chat("trim-restart", "again")).toBe("again-reply");
    await drain("trim-restart");
    expect(flushCalls(recovered).some((flush) => flush.includes("TRIM-0 "))).toBe(true);
  });

  it("a stale reset after a failed trim flush still flushes the turns written since compaction", async () => {
    let flushAttempts = 0;
    const complete = vi.fn(async (params: Call) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) {
        flushAttempts++;
        if (flushAttempts <= 2) throw new Error("boom");
        return mkAssistant("facts noted");
      }
      if (sys.includes(COMPACTION_MARKER)) return mkAssistant(FIVE_SECTION_SUMMARY);
      return mkAssistant("trim-reply");
    });
    const agent = await setupAgent(complete, 120_000, 1);
    seedSession("trim-stale", markedLines("TRIM", 30));

    expect(await agent.chat("trim-stale", "hello-before-reset")).toBe("trim-reply");
    expect(complete.mock.calls.filter(isCompaction)).toHaveLength(1);
    expect(flushCalls(complete).some((flush) => flush.includes("hello-before-reset"))).toBe(false);

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * 60_000 });
    expect(await agent.chat("trim-stale", "after-idle")).toContain("trim-reply");
    await drain("trim-stale");

    const recovery = flushCalls(complete).at(-1) ?? "";
    expect(recovery.split("TRIM-29 ")).toHaveLength(2);
    expect(recovery.split("hello-before-reset")).toHaveLength(2);
  });

  it("an in-turn flush for a turn that then fails never skips the next saved athlete line", async () => {
    let mainTurns = 0;
    const complete = vi.fn(async (params: Call) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant("facts noted");
      if (sys.includes(COMPACTION_MARKER)) return mkAssistant(FIVE_SECTION_SUMMARY);
      mainTurns++;
      if (mainTurns === 1) {
        throw new Error("Request exceeds the maximum context length of 272000 tokens");
      }
      if (mainTurns === 2) throw new Error("main turn unavailable");
      return mkAssistant("recovered");
    });
    const agent = await setupAgent(complete, 80_000);
    await expect(agent.chat("overflow-failed", "lost-line-xyz")).rejects.toThrow();
    await drain("overflow-failed");
    expect(flushCalls(complete)).toHaveLength(1);
    expect(flushCalls(complete)[0]).toContain("lost-line-xyz");

    expect(await agent.chat("overflow-failed", "saved-line-xyz")).toBe("recovered");
    growPastTheTrimLimit("overflow-failed");
    await agent.chat("overflow-failed", "next");
    const lastFlush = flushCalls(complete).at(-1) ?? "";
    expect(lastFlush).toContain("saved-line-xyz");
    expect(lastFlush).toContain("recovered");
  });

  it("an overflow-recovery flush does not resend the in-progress user line on the next flush", async () => {
    let mainTurns = 0;
    const complete = vi.fn(async (params: Call) => {
      const sys = params.system ?? "";
      if (sys.includes(FLUSH_MARKER)) return mkAssistant("facts noted");
      if (sys.includes(COMPACTION_MARKER)) return mkAssistant(FIVE_SECTION_SUMMARY);
      mainTurns++;
      if (mainTurns === 1) {
        throw new Error("Request exceeds the maximum context length of 272000 tokens");
      }
      return mkAssistant("recovered");
    });
    const agent = await setupAgent(complete, 80_000);
    expect(await agent.chat("overflow-watermark", "hello-unique-xyz")).toBe("recovered");
    await drain("overflow-watermark");
    expect(flushCalls(complete)).toHaveLength(1);
    expect(flushCalls(complete)[0]).toContain("hello-unique-xyz");

    growPastTheTrimLimit("overflow-watermark");
    await agent.chat("overflow-watermark", "next");
    const flushes = flushCalls(complete);
    expect(flushes).toHaveLength(2);
    expect(flushes[1]).not.toContain("hello-unique-xyz");
    expect(flushes[1]).toContain("recovered");
  });
});
