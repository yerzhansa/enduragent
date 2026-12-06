import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { withTestModelProfiles } from "./helpers/model-profiles.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { Sport } from "../src/sport.js";
import type { ChatStorePort } from "../src/host-ports.js";
import { SUMMARY_PREFIX } from "../src/agent/history-limit.js";
import { ConversationCompactionScheduler } from "../src/agent/compaction-scheduler.js";
import type { ContextEntry, ConversationContextPort } from "../src/agent/conversation-context.js";

let tempHome: string;
let origHome: string | undefined;
let dataDir: string;

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "cc-append-only-"));
  origHome = process.env.HOME;
  process.env.HOME = tempHome;
  dataDir = join(tempHome, ".cycling-coach");
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  vi.resetModules();
});

afterEach(() => {
  process.env.HOME = origHome;
  rmSync(tempHome, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function reply(text: string) {
  return {
    text,
    toolCalls: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    stopReason: "stop" as const,
  };
}

const FRESH_TS = new Date().toISOString();

function seedSession(chatId: string): void {
  const sessionsDir = join(dataDir, "sessions");
  mkdirSync(sessionsDir, { recursive: true });
  const lines = [
    { role: "system", content: `${SUMMARY_PREFIX}\nProtect the knee.`, ts: FRESH_TS },
    ...Array.from({ length: 30 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `TRIM-MARK-${index} ${"x".repeat(2_400)}`,
      ts: FRESH_TS,
    })),
  ];
  writeFileSync(
    join(sessionsDir, `${chatId}.jsonl`),
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
  );
}

function desktopContext(): ConversationContextPort {
  const tail: ContextEntry[] = Array.from({ length: 15 }, (_, index) => ({
    seq: index + 2,
    kind: "turn",
    localDay: "1998-03-02",
    tokens: 1_440,
    messages: [
      { role: "user", content: `TRIM-MARK-${index * 2} ${"x".repeat(2_400)}` },
      { role: "assistant", content: `TRIM-MARK-${index * 2 + 1} ${"x".repeat(2_400)}` },
    ],
    facts: {},
  }));
  return {
    chatId: "desktop",
    compaction: new ConversationCompactionScheduler({
      localDay: () => "1998-03-02",
      onError: () => undefined,
    }),
    read: async () => ({
      originSeq: 1,
      flushedThroughSeq: 0,
      episodes: [
        {
          firstSeq: 1,
          lastSeq: 1,
          firstDay: "1998-03-01",
          lastDay: "1998-03-01",
          text: "Protect the knee.",
        },
      ],
      tail,
    }),
    readFlushWindow: async () => [],
    advanceFlushWatermark: async () => undefined,
    commitEpisode: async () => "stale",
  };
}

async function setupAgent(complete: ReturnType<typeof vi.fn>, continuousChatId: string) {
  vi.doMock("../src/agent/codex/responses.js", () => ({ codexResponses: complete }));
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
  const inner = ports.chatStore;
  const overwriteHistory = vi.fn(inner.overwriteHistory.bind(inner));
  const archivePreCompact = vi.fn(inner.archivePreCompact.bind(inner));
  const chatStore: ChatStorePort = {
    hasSession: (chatId) => inner.hasSession(chatId),
    ...(continuousChatId === "desktop" ? { conversationContext: desktopContext() } : {}),
    load: (chatId) => inner.load(chatId),
    appendTurn: (...args) => inner.appendTurn(...args),
    persistDecisionContext: (input) => inner.persistDecisionContext(input),
    overwriteHistory,
    resetConversation: (input, options) => inner.resetConversation(input, options),
    loadUnflushedResetArchive: (chatId) => inner.loadUnflushedResetArchive(chatId),
    markResetArchiveFlushed: (chatId, ref) => inner.markResetArchiveFlushed(chatId, ref),
    archivePreCompact,
  };
  const agent = new CoachAgent(cyclingSport as unknown as Sport, {
    ...ports,
    chatStore,
    config: withTestModelProfiles({ ...ports.config, contextWindowTokens: 120_000 }),
  });
  return { agent, overwriteHistory, archivePreCompact };
}

describe("append-only conversation history", () => {
  it("reads the desktop request from the conversation context without rewriting history", async () => {
    const complete = vi.fn(async () => reply("final-reply"));
    const { agent, overwriteHistory, archivePreCompact } = await setupAgent(complete, "desktop");
    seedSession("desktop");

    const text = await agent.chat("desktop", "hello");

    expect(text).toBe("final-reply");
    expect(complete).toHaveBeenCalledTimes(1);
    expect(overwriteHistory).not.toHaveBeenCalled();
    expect(archivePreCompact).not.toHaveBeenCalled();
    const request = JSON.stringify(complete.mock.calls[0]);
    expect(request).not.toContain("TRIM-MARK-0 ");
    expect(request).toContain("TRIM-MARK-29 ");
    expect(request).toContain("Protect the knee.");
    expect(request).toContain("[Earlier in this conversation]");
    expect(request).toContain("hello");
    const session = readFileSync(join(dataDir, "sessions", "desktop.jsonl"), "utf-8");
    expect(session).toContain("TRIM-MARK-0 ");
    expect(session).toContain("final-reply");
    expect(readdirSync(join(dataDir, "sessions")).some((name) => name.includes("precompact"))).toBe(
      false,
    );
  });

  it("keeps flushing, summarizing and rewriting history for other chats", async () => {
    let calls = 0;
    const complete = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return reply("facts noted");
      if (calls === 2) return reply("## Coach Stance\n- Hold volume");
      return reply("final-reply");
    });
    const { agent, overwriteHistory, archivePreCompact } = await setupAgent(complete, "desktop");
    seedSession("telegram:42");

    const text = await agent.chat("telegram:42", "hello");

    expect(text).toBe("final-reply");
    expect(complete.mock.calls.length).toBeGreaterThan(2);
    expect(archivePreCompact).toHaveBeenCalledTimes(1);
    expect(overwriteHistory).toHaveBeenCalledTimes(1);
    const session = readFileSync(join(dataDir, "sessions", "telegram:42.jsonl"), "utf-8");
    expect(session).not.toContain("TRIM-MARK-0 ");
  });
});
