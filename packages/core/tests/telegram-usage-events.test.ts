import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UsageEvent } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNpmCoachLanguage } from "../src/language-preference.js";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";
import { defaultPairingState, saveAllowedSenders } from "../src/channels/allowed-senders.js";

const grammyFake = vi.hoisted(() => ({
  bot: undefined as ((token: string) => unknown) | undefined,
  InputFile: class FakeInputFile {
    constructor(
      readonly data: Buffer,
      readonly filename: string,
    ) {}
  },
  GrammyError: class FakeGrammyError extends Error {},
}));
vi.mock("grammy", () => ({
  Bot: function FakeBot(this: unknown, token: string) {
    if (grammyFake.bot === undefined) throw new Error("Test bug: no fake bot queued");
    return grammyFake.bot(token);
  },
  InputFile: grammyFake.InputFile,
  GrammyError: grammyFake.GrammyError,
}));

const WELCOME_USAGE = "This bot sends anonymous usage data to Enduragent";

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "cc-tg-usage-"));
  mkdirSync(join(dataDir, "sessions"), { recursive: true });
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function buildBot(sharing: boolean) {
  const bot = {
    api: {
      sendMessage: vi.fn(async () => undefined),
      setMyCommands: vi.fn(async () => true),
      config: { use: vi.fn() },
    },
    use: vi.fn(),
    callbackQuery: vi.fn(),
    command: vi.fn(),
    on: vi.fn(),
    stop: vi.fn(async () => undefined),
    catch: vi.fn(),
  };
  grammyFake.bot = () => bot;
  const recorded: UsageEvent[] = [];
  const engine = {
    chat: vi.fn(async () => ({ text: "reply text" })),
    hasSession: vi.fn(async () => ({ hasSession: false })),
    resetSession: vi.fn(async () => ({ memoryFlushed: true })),
    getAthleteState: vi.fn(),
  };
  const confirmations = {
    peek: vi.fn(() => undefined),
    confirm: vi.fn(),
    cancel: vi.fn(),
    clear: vi.fn(),
  };
  const { createTelegramBot } = await import("../src/channels/telegram.js");
  const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
  saveAllowedSenders(dataDir, () => ({
    ...defaultPairingState(),
    dmPolicy: "allowlist",
    allowFrom: ["777"],
    primaryOperator: "777",
  }));
  const host = {
    ...createNpmTelegramHost({
      shutdown: async () => undefined,
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
      confirmations: confirmations as never,
      dataDir,
    }),
    usage: {
      recorder: { record: (event: UsageEvent) => recorded.push(event) },
      sharing: () => sharing,
    },
  };
  const { drainPending } = createTelegramBot({
    webhookPolicy: "delete-before-polling",
    token: "FAKE_TOKEN",
    engine: engine as never,
    host,
    dataDir,
  });
  await drainPending();
  const handler = (kind: "command" | "on", name: string) => {
    const call = bot[kind].mock.calls.find((entry: unknown[]) => entry[0] === name);
    if (call === undefined) throw new Error(`${name} not registered`);
    return call[1] as (ctx: unknown) => Promise<void>;
  };
  return { engine, recorded, drainPending, handler };
}

function ctx(text = "how was my ride?") {
  return {
    chat: { id: 777 },
    from: { id: 777 },
    match: "",
    message: { text },
    reply: vi.fn(async (_text: string) => undefined),
    replyWithDocument: vi.fn(async () => undefined),
    replyWithPhoto: vi.fn(async () => undefined),
    replyWithChatAction: vi.fn(async () => true),
  };
}

describe("Telegram usage events", () => {
  it("counts a new conversation and a sent message without their text", async () => {
    const { recorded, drainPending, handler } = await buildBot(true);
    const context = ctx();
    await handler("on", "message:text")(context);
    await drainPending();
    expect(recorded).toEqual([{ name: "conversation_started" }, { name: "message_sent" }]);
    expect(JSON.stringify(recorded)).not.toContain("ride");
  });

  it("tells a newcomer about usage data in the welcome while sharing", async () => {
    const { drainPending, handler } = await buildBot(true);
    const context = ctx();
    await handler("on", "message:text")(context);
    await drainPending();
    expect(String(context.reply.mock.calls[0]?.[0])).toContain(WELCOME_USAGE);
  });

  it("leaves the usage paragraph out when sharing is off", async () => {
    const { drainPending, handler } = await buildBot(false);
    const context = ctx();
    await handler("command", "start")(context);
    await drainPending();
    const replies = context.reply.mock.calls.map((call) => String(call[0]));
    expect(replies.some((reply) => reply.startsWith("Welcome to Cycling Coach!"))).toBe(true);
    expect(replies.some((reply) => reply.includes(WELCOME_USAGE))).toBe(false);
  });

  it("counts /start as a new conversation only when the reset succeeds", async () => {
    const ok = await buildBot(true);
    await ok.handler("command", "start")(ctx());
    await ok.drainPending();
    expect(ok.recorded).toEqual([{ name: "conversation_started" }]);

    const failing = await buildBot(true);
    failing.engine.resetSession.mockRejectedValueOnce(new Error("boom"));
    await failing.handler("command", "start")(ctx());
    await failing.drainPending();
    expect(failing.recorded).toEqual([]);
  });
});
