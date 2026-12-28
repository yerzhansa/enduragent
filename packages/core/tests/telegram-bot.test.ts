import { createNpmCoachLanguage } from "../src/language-preference.js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultPairingState, saveAllowedSenders } from "../src/channels/allowed-senders.js";
import { GARMIN_DATA_ATTRIBUTION } from "../src/agent/garmin-attribution.js";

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

type TestApiCall = (method: string, payload: unknown, signal?: AbortSignal) => Promise<unknown>;
type TestApiTransformer = (
  previous: TestApiCall,
  method: string,
  payload: unknown,
  signal?: AbortSignal,
) => Promise<unknown>;

let dataDir: string;
const ENV_KEYS = [
  "CYCLING_COACH_OPERATOR_ID",
  "CYCLING_COACH_DM_POLICY",
  "CYCLING_COACH_MANAGED_DEPLOY",
];
let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "cc-tg-bot-"));
  mkdirSync(join(dataDir, "sessions"), { recursive: true });
  savedEnv = {};
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  vi.resetModules();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  rmSync(dataDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function seedSession(chatId: string): void {
  writeFileSync(
    join(dataDir, "sessions", `telegram:${chatId}.jsonl`),
    JSON.stringify({ role: "user", content: "x", ts: Date.now() }),
  );
}

function installTelegramBotMock() {
  const commandHandlers = new Map<string, (ctx: unknown) => Promise<void>>();
  const onHandlers = new Map<string, (ctx: unknown) => Promise<void>>();
  const bot = {
    api: {
      setMyCommands: vi.fn(async () => true),
      config: { use: vi.fn() },
    },
    use: vi.fn(),
    callbackQuery: vi.fn(),
    command: vi.fn((name: string, handler: (ctx: unknown) => Promise<void>) => {
      commandHandlers.set(name, handler);
    }),
    on: vi.fn((name: string, handler: (ctx: unknown) => Promise<void>) => {
      onHandlers.set(name, handler);
    }),
    catch: vi.fn(),
  };
  grammyFake.bot = () => bot;
  return { bot, commandHandlers, onHandlers };
}

async function createTestTelegramBot(
  agent: {
    readonly chat: unknown;
    readonly resetSession: unknown;
    readonly hasSession: unknown;
    readonly getAthleteState: unknown;
    readonly confirmations?: { peek: unknown; confirm: unknown; cancel: unknown; clear: unknown };
  },
  reference?: object,
  webhookPolicy: "delete-before-polling" | "preserve" = "delete-before-polling",
  polling?: {
    readonly onPollingSuccess: () => void;
    readonly onPollingFailure: () => void;
  },
) {
  const [{ createTelegramBot }, { createTestTelegramHost }] = await Promise.all([
    import("../src/channels/telegram.js"),
    import("./helpers/telegram-test-host.js"),
  ]);
  const confirmations = agent.confirmations ?? {
    peek: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
    clear: vi.fn(),
  };
  return createTelegramBot({
    token: "FAKE_TOKEN",
    webhookPolicy,
    engine: agent as never,
    host: createTestTelegramHost({
      language: createNpmCoachLanguage(dataDir),
      confirmations: confirmations as never,
      dataDir,
      ...(reference === undefined ? {} : { reference: reference as never }),
    }),
    dataDir,
    ...polling,
  });
}

describe("createTelegramBot — webhook ownership", () => {
  it("preserves an existing webhook only for grammY's implicit polling-start deletion", async () => {
    const transformers: TestApiTransformer[] = [];
    const transport = vi.fn(async () => ({ ok: true as const, result: true as const }));
    const bot = {
      api: {
        sendMessage: vi.fn(async () => undefined),
        setMyCommands: vi.fn(async () => true),
        config: {
          use: vi.fn((transformer: TestApiTransformer) => {
            transformers.push(transformer);
          }),
        },
      },
      use: vi.fn(),
      callbackQuery: vi.fn(),
      command: vi.fn(),
      on: vi.fn(),
      catch: vi.fn(),
      start: vi.fn(async () => {
        const invoke = transformers.reduce<TestApiCall>(
          (previous, transformer) => (method, payload, signal) =>
            transformer(previous, method, payload, signal),
          transport,
        );
        await invoke("deleteWebhook", {
          drop_pending_updates: undefined,
        });
      }),
      stop: vi.fn(async () => undefined),
    };
    grammyFake.bot = () => bot;
    const agent = {
      chat: vi.fn(),
      resetSession: vi.fn(),
      hasSession: vi.fn(),
      getAthleteState: vi.fn(),
    };
    const runtime = await createTestTelegramBot(agent, undefined, "preserve");

    await runtime.start();
    expect(transport).not.toHaveBeenCalled();

    const invoke = transformers.reduce<TestApiCall>(
      (previous, transformer) => (method, payload, signal) =>
        transformer(previous, method, payload, signal),
      transport,
    );
    await invoke("deleteWebhook", { drop_pending_updates: false });
    expect(transport).toHaveBeenCalledOnce();

    await runtime.start();
    expect(transport).toHaveBeenCalledOnce();
  });

  it("observes getUpdates health without owning retries", async () => {
    const transformers: TestApiTransformer[] = [];
    const bot = {
      api: {
        sendMessage: vi.fn(async () => undefined),
        setMyCommands: vi.fn(async () => true),
        config: {
          use: vi.fn((transformer: TestApiTransformer) => transformers.push(transformer)),
        },
      },
      use: vi.fn(),
      callbackQuery: vi.fn(),
      command: vi.fn(),
      on: vi.fn(),
      catch: vi.fn(),
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    };
    grammyFake.bot = () => bot;
    const onPollingSuccess = vi.fn();
    const onPollingFailure = vi.fn();
    await createTestTelegramBot(
      {
        chat: vi.fn(),
        resetSession: vi.fn(),
        hasSession: vi.fn(),
        getAthleteState: vi.fn(),
      },
      undefined,
      "delete-before-polling",
      { onPollingSuccess, onPollingFailure },
    );
    const transport = vi.fn(async () => ({ ok: true }));
    const invoke = transformers.reduce<TestApiCall>(
      (previous, transformer) => (method, payload, signal) =>
        transformer(previous, method, payload, signal),
      transport,
    );

    await invoke("getUpdates", {});
    await invoke("sendMessage", {});
    expect(onPollingSuccess).toHaveBeenCalledOnce();
    expect(onPollingFailure).not.toHaveBeenCalled();

    const failure = new Error("offline");
    await expect(
      transformers.reduce<TestApiCall>(
        (previous, transformer) => (method, payload, signal) =>
          transformer(previous, method, payload, signal),
        async () => Promise.reject(failure),
      )("getUpdates", {}),
    ).rejects.toBe(failure);
    expect(onPollingFailure).toHaveBeenCalledOnce();
  });

  it("reports a Telegram error envelope from getUpdates as a failed poll", async () => {
    const transformers: TestApiTransformer[] = [];
    const bot = {
      api: {
        sendMessage: vi.fn(async () => undefined),
        setMyCommands: vi.fn(async () => true),
        config: {
          use: vi.fn((transformer: TestApiTransformer) => transformers.push(transformer)),
        },
      },
      use: vi.fn(),
      callbackQuery: vi.fn(),
      command: vi.fn(),
      on: vi.fn(),
      catch: vi.fn(),
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    };
    grammyFake.bot = () => bot;
    const onPollingSuccess = vi.fn();
    const onPollingFailure = vi.fn();
    await createTestTelegramBot(
      { chat: vi.fn(), resetSession: vi.fn(), hasSession: vi.fn(), getAthleteState: vi.fn() },
      undefined,
      "delete-before-polling",
      { onPollingSuccess, onPollingFailure },
    );
    const invoke = transformers.reduce<TestApiCall>(
      (previous, transformer) => (method, payload, signal) =>
        transformer(previous, method, payload, signal),
      vi.fn(async () => ({ ok: false, error_code: 409, description: "Conflict" })),
    );

    await expect(invoke("getUpdates", {})).resolves.toMatchObject({ ok: false });

    expect(onPollingSuccess).not.toHaveBeenCalled();
    expect(onPollingFailure).toHaveBeenCalledOnce();
  });
});

describe("createTelegramBot — Garmin attribution carriage", () => {
  it("delivers /status attribution and resends the identical attributed answer", async () => {
    const { commandHandlers, onHandlers } = installTelegramBotMock();
    const attributedAnswer = `Fitness is steady.\n\n${GARMIN_DATA_ATTRIBUTION}`;
    const agent = {
      chat: vi.fn(async () => ({ text: attributedAnswer })),
      resetSession: vi.fn(),
      hasSession: vi.fn(async () => ({ hasSession: true })),
      getAthleteState: vi.fn(),
      confirmations: { peek: vi.fn(), confirm: vi.fn(), cancel: vi.fn(), clear: vi.fn() },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["73"],
      primaryOperator: "73",
    }));

    const handle = await createTestTelegramBot(agent);
    const replies: string[] = [];
    const ctx = {
      chat: { id: 73 },
      from: { id: 73 },
      message: { text: "/status", message_id: 10 },
      reply: vi.fn(async (text: string) => {
        replies.push(text);
      }),
      replyWithChatAction: vi.fn(async () => undefined),
    };

    await commandHandlers.get("status")!(ctx);
    await handle.drainPending();

    expect(agent.chat).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: "telegram:73", message: "/status" }),
      expect.any(Function),
    );
    expect(replies).toContain(attributedAnswer);

    ctx.message = { text: "resend", message_id: 11 };
    await onHandlers.get("message:text")!(ctx);
    await handle.drainPending();

    expect(agent.chat).toHaveBeenCalledOnce();
    expect(replies.filter((text) => text === attributedAnswer)).toHaveLength(2);
  });

  it("omits a raw-snapshot document caption without confirmed Garmin data", async () => {
    const { commandHandlers } = installTelegramBotMock();
    const agent = {
      chat: vi.fn(),
      resetSession: vi.fn(),
      hasSession: vi.fn(),
      getAthleteState: vi.fn(),
      confirmations: { peek: vi.fn(), confirm: vi.fn(), cancel: vi.fn(), clear: vi.fn() },
    };
    const reference = {
      runSync: vi.fn(),
      maybeRefreshIfStale: vi.fn(async () => ({ kind: "fresh" as const })),
      loadLatest: vi.fn(() => ({
        metadata: {
          schema_version: "1",
          last_updated: "1999-04-03T10:00:00Z",
          freshness: "fresh",
        },
        athlete_profile: { id: "synthetic-athlete" },
        current_status: {},
        derived_metrics: { padding: "x".repeat(70_000) },
        recent_activities: [],
        planned_workouts: [],
        wellness_data: {},
      })),
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["73"],
      primaryOperator: "73",
    }));

    await createTestTelegramBot(agent, reference);
    const replyWithDocument = vi.fn(
      async (_file: unknown, _options?: { caption?: string }) => undefined,
    );
    const ctx = {
      match: "raw",
      chat: { id: 73 },
      from: { id: 73 },
      reply: vi.fn(async () => undefined),
      replyWithDocument,
    };

    await commandHandlers.get("snapshot")!(ctx);

    expect(replyWithDocument).toHaveBeenCalledOnce();
    expect(replyWithDocument.mock.calls[0]![1]).toBeUndefined();
  });
});

describe("createTelegramBot — no security broadcast", () => {
  it("REGRESSION (CRITICAL): startup with no allowed-senders.json does NOT call bot.api.sendMessage", async () => {
    const sendMessage = vi.fn(async () => undefined);
    const middleware: unknown[] = [];
    const use = vi.fn((handler: unknown) => {
      middleware.push(handler);
    });
    const command = vi.fn();
    const on = vi.fn();
    const bot = {
      api: { sendMessage, setMyCommands: vi.fn(async () => true), config: { use: vi.fn() } },
      use,
      callbackQuery: vi.fn(),
      command,
      on,
      catch: vi.fn(),
    };

    grammyFake.bot = () => bot;

    const agent = {
      chat: vi.fn(),
      resetSession: vi.fn(),
      hasSession: vi.fn(),
      getAthleteState: vi.fn(),
      confirmations: { peek: vi.fn(), confirm: vi.fn(), cancel: vi.fn(), clear: vi.fn() },
    };

    const [{ createTelegramBot }, { createTestTelegramHost }] = await Promise.all([
      import("../src/channels/telegram.js"),
      import("./helpers/telegram-test-host.js"),
    ]);
    const host = createTestTelegramHost({
      language: createNpmCoachLanguage(dataDir),
      confirmations: agent.confirmations,
      dataDir,
    });
    createTelegramBot({
      token: "FAKE_TOKEN",
      webhookPolicy: "delete-before-polling",
      engine: agent as never,
      host,
      dataDir,
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(middleware[0]).not.toBe(host.access.middleware);
    expect(middleware[1]).toBe(host.access.middleware);
    expect(on).toHaveBeenCalledWith("callback_query:data", expect.any(Function));
  });
});
