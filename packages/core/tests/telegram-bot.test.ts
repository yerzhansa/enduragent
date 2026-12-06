import { createNpmCoachLanguage } from "../src/language-preference.js";
import { LANGUAGE_OPTIONS, type CoachLanguage } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";
import { defaultPairingState, saveAllowedSenders } from "../src/channels/allowed-senders.js";
import { notifyNpmTelegramUpdate } from "../src/channels/npm-telegram-host.js";
import { GARMIN_DATA_ATTRIBUTION } from "../src/agent/garmin-attribution.js";

const SAMPLE_UPDATE = {
  current: "2026.5.5",
  latest: "2026.5.10",
  updateAvailable: true as const,
};

function sampleUpdatePorts(knownChatIds: string[]) {
  return {
    checkForUpdateWithDailyTelemetry: vi.fn(async () => SAMPLE_UPDATE),
    getKnownTelegramChatIds: vi.fn(() => knownChatIds),
    getLastNotifiedVersion: vi.fn(() => null),
    setLastNotifiedVersion: vi.fn(),
  };
}

const broadcastPhrasebook = await createPhrasebook({ tag: "en", locale: "en-GB" });
function broadcastLanguage(): CoachLanguage {
  return {
    options: LANGUAGE_OPTIONS,
    resolveFor: async () => ({ language: "en", source: "default", locale: "en-GB" }),
    phrasebookFor: async () => broadcastPhrasebook,
    current: async () => ({
      value: null,
      origin: "unset",
      resolved: { language: "en", source: "default", locale: "en-GB" },
    }),
    set: async () => ({ value: null, origin: "unset" }),
  };
}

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
  const [{ createTelegramBot }, { createNpmTelegramHost }] = await Promise.all([
    import("../src/channels/telegram.js"),
    import("../src/channels/npm-telegram-host.js"),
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
    host: createNpmTelegramHost({
      shutdown: vi.fn(async () => undefined),
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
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

describe("notifyUpdate — broadcast filtering (L3)", () => {
  it("retries a chat whose notice failed on the next check without re-sending to delivered chats", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111", "22222"],
      primaryOperator: "11111",
    }));
    const ports = {
      checkForUpdateWithDailyTelemetry: vi.fn(async () => SAMPLE_UPDATE),
      getKnownTelegramChatIds: vi.fn(() => ["11111", "22222"]),
    };
    const sentTo = async (sendMessage: (chatId: string) => Promise<unknown>) => {
      const sender = { sendMessage: vi.fn(sendMessage) };
      await notifyNpmTelegramUpdate(sender, dataDir, cyclingBinary, broadcastLanguage(), ports);
      return sender.sendMessage.mock.calls.map(([chatId]) => chatId);
    };

    const first = await sentTo(async (chatId) => {
      if (chatId === "11111") throw new Error("unavailable");
    });
    const second = await sentTo(async () => undefined);
    const third = await sentTo(async () => undefined);

    expect({ first, second, third }).toEqual({
      first: ["11111", "22222"],
      second: ["11111"],
      third: [],
    });
  });

  it("retries every chat on the next check when every notice failed", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111", "22222"],
      primaryOperator: "11111",
    }));
    const ports = {
      checkForUpdateWithDailyTelemetry: vi.fn(async () => SAMPLE_UPDATE),
      getKnownTelegramChatIds: vi.fn(() => ["11111", "22222"]),
    };
    const sendMessage = vi.fn(async (chatId: string) => {
      if (sendMessage.mock.calls.length <= 2) throw new Error(`sealed ${chatId}`);
    });

    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      broadcastLanguage(),
      ports,
    );
    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      broadcastLanguage(),
      ports,
    );

    expect(sendMessage.mock.calls.map(([chatId]) => chatId)).toEqual([
      "11111",
      "22222",
      "11111",
      "22222",
    ]);
  });

  it("does not re-send a release that an older version already recorded as notified", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111"],
      primaryOperator: "11111",
    }));
    writeFileSync(join(dataDir, "last-notified-version"), SAMPLE_UPDATE.latest);
    const sendMessage = vi.fn(async () => undefined);

    await notifyNpmTelegramUpdate({ sendMessage }, dataDir, cyclingBinary, broadcastLanguage(), {
      checkForUpdateWithDailyTelemetry: vi.fn(async () => SAMPLE_UPDATE),
      getKnownTelegramChatIds: vi.fn(() => ["11111"]),
    });

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("announces a newer release after an older version recorded the previous one", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111"],
      primaryOperator: "11111",
    }));
    writeFileSync(join(dataDir, "last-notified-version"), SAMPLE_UPDATE.current);
    const sendMessage = vi.fn(async () => undefined);

    await notifyNpmTelegramUpdate({ sendMessage }, dataDir, cyclingBinary, broadcastLanguage(), {
      checkForUpdateWithDailyTelemetry: vi.fn(async () => SAMPLE_UPDATE),
      getKnownTelegramChatIds: vi.fn(() => ["11111"]),
    });

    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("filters chat-ids to allowFrom subset (allowlist mode)", async () => {
    seedSession("11111");
    seedSession("22222");
    seedSession("99999");
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111", "22222"],
      primaryOperator: "11111",
    }));

    const sendMessage = vi.fn(async (_chatId: string, _message: string) => undefined);
    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      broadcastLanguage(),
      sampleUpdatePorts(["11111", "22222", "99999"]),
    );

    const calledIds = sendMessage.mock.calls.map((c: unknown[]) => String(c[0])).sort();
    expect(calledIds).toEqual(["11111", "22222"]);
    expect(calledIds).not.toContain("99999");
  });

  it("does not re-broadcast an already-notified version on a second firing (idempotent)", async () => {
    seedSession("11111");
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111"],
      primaryOperator: "11111",
    }));

    const sendMessage = vi.fn(async (_chatId: string, _message: string) => undefined);
    const sender = { sendMessage };
    const ports = {
      checkForUpdateWithDailyTelemetry: vi.fn(async () => SAMPLE_UPDATE),
      getKnownTelegramChatIds: vi.fn(() => ["11111"]),
    };
    await notifyNpmTelegramUpdate(sender, dataDir, cyclingBinary, broadcastLanguage(), ports);
    expect(sendMessage).toHaveBeenCalledTimes(1);

    await notifyNpmTelegramUpdate(sender, dataDir, cyclingBinary, broadcastLanguage(), ports);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("broadcasts to all known chats when CYCLING_COACH_DM_POLICY=open (env-var-only escape)", async () => {
    seedSession("11111");
    seedSession("99999");
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111"],
      primaryOperator: "11111",
    }));
    process.env.CYCLING_COACH_DM_POLICY = "open";

    const sendMessage = vi.fn(async (_chatId: string, _message: string) => undefined);
    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      broadcastLanguage(),
      sampleUpdatePorts(["11111", "99999"]),
    );

    const calledIds = sendMessage.mock.calls.map((c: unknown[]) => String(c[0])).sort();
    expect(calledIds).toEqual(["11111", "99999"]);
  });

  it("does NOT broadcast in default-pairing mode (no allowed senders → empty filter)", async () => {
    seedSession("99999");

    const sendMessage = vi.fn(async (_chatId: string, _message: string) => undefined);
    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      broadcastLanguage(),
      sampleUpdatePorts(["99999"]),
    );

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("managed deploy broadcast points at image redeploys instead of /update", async () => {
    seedSession("11111");
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["11111"],
      primaryOperator: "11111",
    }));
    process.env.CYCLING_COACH_MANAGED_DEPLOY = "1";

    const sendMessage = vi.fn(async (_chatId: string, _message: string) => undefined);
    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      broadcastLanguage(),
      sampleUpdatePorts(["11111"]),
    );

    const message = sendMessage.mock.calls[0]?.[1] ?? "";
    expect(message).toContain("Update available: 2026.5.5");
    expect(message).toContain("Send /whatsnew to see what changed.");
    expect(message).toContain("container image");
    expect(message).toContain("GHCR image");
    expect(message).toContain("Railway");
    expect(message).not.toContain("/update to install");
    expect(message).not.toContain("Want the bot running");
    expect(message).not.toContain("railway.com/deploy");
    expect(message).toContain("Desktop app for macOS is available: https://enduragent.icu");
    expect(message).not.toContain("https://tally.so/r/b5Dv4g");
    expect(message).not.toContain("Help shape what Cycling Coach builds next");
    expect(message).not.toContain("x.com/yerzhansa");
  });
});

describe("createTelegramBot — startup diagnostic + no security broadcast", () => {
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

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const agent = {
      chat: vi.fn(),
      resetSession: vi.fn(),
      hasSession: vi.fn(),
      getAthleteState: vi.fn(),
      confirmations: { peek: vi.fn(), confirm: vi.fn(), cancel: vi.fn(), clear: vi.fn() },
    };

    const [{ createTelegramBot }, { createNpmTelegramHost }] = await Promise.all([
      import("../src/channels/telegram.js"),
      import("../src/channels/npm-telegram-host.js"),
    ]);
    const host = createNpmTelegramHost({
      shutdown: vi.fn(async () => undefined),
      language: createNpmCoachLanguage(dataDir),
      binary: cyclingBinary,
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
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\[security\] Telegram allowlist: pairing mode/),
    );
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringMatching(/No allowed senders configured.*cycling-coach add-sender/),
    );
    errSpy.mockRestore();
  });

  it("startup diagnostic logs primary operator id when allowed-senders.json exists", async () => {
    saveAllowedSenders(dataDir, () => ({
      ...defaultPairingState(),
      dmPolicy: "allowlist",
      allowFrom: ["12345"],
      primaryOperator: "12345",
    }));

    const sendMessage = vi.fn(async () => undefined);
    const bot = {
      api: { sendMessage, setMyCommands: vi.fn(async () => true), config: { use: vi.fn() } },
      use: vi.fn(),
      callbackQuery: vi.fn(),
      command: vi.fn(),
      on: vi.fn(),
      catch: vi.fn(),
    };
    grammyFake.bot = () => bot;

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const agent = {
      chat: vi.fn(),
      resetSession: vi.fn(),
      hasSession: vi.fn(),
      getAthleteState: vi.fn(),
    };
    await createTestTelegramBot(agent);

    const allLogs = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(allLogs).toMatch(
      /\[security\] Telegram allowlist: allowlist mode \(1 allowed senders, primary: 12345\)/,
    );
    expect(allLogs).not.toMatch(/No allowed senders configured/);
    errSpy.mockRestore();
  });
});
