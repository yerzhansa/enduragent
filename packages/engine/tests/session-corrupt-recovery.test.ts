import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  chmodSync,
  linkSync,
  lstatSync,
  writeFileSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { Sport } from "../src/sport.js";

let tempHome: string;
let origHome: string | undefined;
let dataDir: string;

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "cc-corrupt-recovery-"));
  origHome = process.env.HOME;
  process.env.HOME = tempHome;
  dataDir = join(tempHome, ".cycling-coach");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, "memory"), { recursive: true });
  vi.resetModules();
});

afterEach(() => {
  process.env.HOME = origHome;
  rmSync(tempHome, { recursive: true, force: true });
  vi.restoreAllMocks();
});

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
  return new CoachAgent(cyclingSport as unknown as Sport, baseAgentConfig(dataDir));
}

function mkAssistant(text: string, stopReason: "stop" | "length" = "stop") {
  return {
    text,
    toolCalls: [],
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
    },
    stopReason,
  };
}

const STALE_TS = "2020-01-01T00:00:00.000Z";

function seedRaw(chatId: string, content: string): void {
  const sessionsDir = join(dataDir, "sessions");
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(join(sessionsDir, `${chatId}.jsonl`), content, "utf-8");
}

async function drain(chatId: string): Promise<void> {
  const { withSessionLock } = await import("../src/agent/session-lock.js");
  await withSessionLock(chatId, async () => {});
}

function listArchives(chatId: string): string[] {
  return readdirSync(join(dataDir, "sessions")).filter((f) =>
    f.startsWith(`${chatId}.jsonl.reset.`),
  );
}

function listSidecars(chatId: string): string[] {
  return readdirSync(join(dataDir, "sessions")).filter((f) =>
    f.startsWith(`${chatId}.jsonl.corrupt.`),
  );
}

describe("CoachAgent corrupt-session recovery", () => {
  it("a stale reset recovers a corrupt session: archive + sidecar, no throw", async () => {
    const complete = vi.fn(async () => mkAssistant("noted"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);
    const valid = JSON.stringify({ role: "user", content: "we agreed: hold volume", ts: STALE_TS });
    seedRaw("corrupt-reset", `${valid}\n{"role":"assistant","content":"torn mid-wri`);

    expect(await agent.chat("corrupt-reset", "hello")).toContain("Started a fresh session");
    await drain("corrupt-reset");

    expect(complete).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(complete.mock.calls[1])).toContain("hold volume");

    const archives = listArchives("corrupt-reset");
    expect(archives).toHaveLength(1);
    expect(readFileSync(join(dataDir, "sessions", archives[0]), "utf-8")).toContain("hold volume");

    const side = listSidecars("corrupt-reset");
    expect(side).toHaveLength(1);
    expect(readFileSync(join(dataDir, "sessions", side[0]), "utf-8")).toContain("torn mid-wri");
  });

  it("chat() continues over a corrupt fresh session", async () => {
    const complete = vi.fn(async () => mkAssistant("recovered-reply"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);
    const fresh = JSON.stringify({
      role: "user",
      content: "earlier turn",
      ts: new Date().toISOString(),
    });
    seedRaw("corrupt-chat", `${fresh}\n{"role":"assistant","content":"torn mid-wri`);

    const text = await agent.chat("corrupt-chat", "hello");

    expect(text).toBe("recovered-reply");
    expect(complete).toHaveBeenCalledTimes(1);
    expect(listSidecars("corrupt-chat")).toHaveLength(1);

    const session = readFileSync(join(dataDir, "sessions", "corrupt-chat.jsonl"), "utf-8");
    expect(session).toContain("earlier turn");
    expect(session).toContain("hello");
    expect(session).toContain("recovered-reply");
    expect(session).not.toContain("torn mid-wri");
  });

  it("a stale reset fails closed when the session file has a second name", async () => {
    const complete = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);
    const stale = JSON.stringify({ role: "user", content: "we agreed: hold volume", ts: STALE_TS });
    seedRaw("shared", `${stale}\n`);
    const session = join(dataDir, "sessions", "shared.jsonl");
    chmodSync(session, 0o600);
    linkSync(session, join(dataDir, "second-name.jsonl"));

    await expect(agent.chat("shared", "hello")).rejects.toThrow(
      "Active reset session target is unsafe.",
    );

    expect(complete).not.toHaveBeenCalled();
    expect(readFileSync(session, "utf-8")).toBe(`${stale}\n`);
    expect(listArchives("shared")).toHaveLength(0);
    await expect(agent.chat("shared", "hello again")).rejects.toThrow(
      "Conversation storage recovery could not be completed.",
    );
  });

  it("chat() stops before the model when the session target is non-regular", async () => {
    const complete = vi.fn();
    const agent = await setupAgent(complete);
    mkdirSync(join(dataDir, "sessions", "unreadable.jsonl"), { recursive: true });

    await expect(agent.chat("unreadable", "hello")).rejects.toThrow("EISDIR");

    expect(complete).not.toHaveBeenCalled();
    expect(lstatSync(join(dataDir, "sessions", "unreadable.jsonl")).isDirectory()).toBe(true);
    expect(listArchives("unreadable")).toHaveLength(0);
  });
});
