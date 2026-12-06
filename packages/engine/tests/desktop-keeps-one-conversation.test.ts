import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cyclingSport } from "@enduragent/sport-cycling";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import type { Sport } from "../src/sport.js";

const BEFORE_RESET_HOUR = "1998-06-15T03:55:00.000Z";
const AFTER_RESET_HOUR = "1998-06-15T04:40:00.000Z";

let tempHome: string;
let origHome: string | undefined;
let dataDir: string;

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "cc-one-conversation-"));
  origHome = process.env.HOME;
  process.env.HOME = tempHome;
  dataDir = join(tempHome, ".cycling-coach");
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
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

async function createAgent() {
  let turn = 0;
  const complete = vi.fn(async () => {
    turn += 1;
    return reply(turn === 1 ? "Ride easy, 45 minutes in zone 2." : "Keep tomorrow easy too.");
  });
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
  const base = baseAgentConfig(dataDir);
  return new CoachAgent(cyclingSport as unknown as Sport, {
    ...base,
    config: {
      ...base.config,
      session: { ...base.config.session, timezone: "UTC", dailyResetHour: 4, idleMinutes: 0 },
    },
    now: () => Date.now(),
  });
}

function sessionFiles(): string[] {
  const sessions = join(dataDir, "sessions");
  return existsSync(sessions) ? readdirSync(sessions) : [];
}

function boundaryChatIds(): string[] {
  const transcripts = join(dataDir, "transcripts");
  if (!existsSync(transcripts)) return [];
  return readdirSync(transcripts)
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(transcripts, name), "utf8").split("\n"))
    .filter((line) => line.includes('"conversation-boundary"'))
    .map((line) => (JSON.parse(line) as { readonly chatId: string }).chatId);
}

async function talkAcrossTheResetHour(chatId: string) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const agent = await createAgent();
  vi.setSystemTime(new Date(BEFORE_RESET_HOUR));
  await agent.chat(chatId, "My left knee is sore after Sunday's ride.");
  vi.setSystemTime(new Date(AFTER_RESET_HOUR));
  const second = await agent.chat(chatId, "Should I still ride today?");
  return { agent, second };
}

describe("the desktop conversation across the daily reset hour", () => {
  it("keeps the desktop history with no fresh-session notice and no boundary", async () => {
    const { agent, second } = await talkAcrossTheResetHour("desktop");

    expect(second).toBe("Keep tomorrow easy too.");
    expect(agent.hasSession("desktop")).toBe(true);
    const session = readFileSync(join(dataDir, "sessions", "desktop.jsonl"), "utf8");
    expect(session).toContain("My left knee is sore after Sunday's ride.");
    expect(session).toContain("Should I still ride today?");
    expect(sessionFiles().filter((name) => name.includes(".reset."))).toEqual([]);
    expect(boundaryChatIds()).toEqual([]);
  });

  it("still resets a Telegram chat at the same times", async () => {
    const { second } = await talkAcrossTheResetHour("telegram:1");

    expect(second.startsWith("Started a fresh session")).toBe(true);
    const session = readFileSync(join(dataDir, "sessions", "telegram:1.jsonl"), "utf8");
    expect(session).not.toContain("My left knee is sore after Sunday's ride.");
    expect(
      sessionFiles().filter((name) => name.startsWith("telegram:1.jsonl.reset.")),
    ).toHaveLength(1);
    expect(boundaryChatIds()).toEqual(["telegram:1"]);
  });
});
