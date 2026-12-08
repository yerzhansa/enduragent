import { createNpmCoachLanguage } from "../src/language-preference.js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APICallError } from "@ai-sdk/provider";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";
import { startTypingHeartbeat, TYPING_HEARTBEAT_MS } from "../src/channels/telegram-typing.js";
import { splitWorkoutCardContent } from "../src/channels/telegram-workout-review.js";

import {
  ConfirmationGate,
  createProposalSummarizers,
  createToolConfirmationPort,
} from "../src/agent/confirmation-gate.js";
import { createPureCoreIntervalsTools } from "../src/sport.js";
import { createPlatformCalendarMutations } from "../src/athlete-data.js";
import { gateMutatingTool } from "../../engine/src/agent/coach-agent.js";
import { createTurnContext } from "../../engine/src/agent/turn-context.js";
import { COACH_EVENT_TAG } from "../src/agent/event-provenance.js";
import type { IntervalsClient } from "intervals-icu-api";
import type { WorkoutApprovalChannel } from "../src/channels/workout-approval.js";
import type { WorkoutReviewDocument } from "../src/workout-change-sets/presentation.js";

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

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "cc-tg-dispatch-"));
  mkdirSync(join(dataDir, "sessions"), { recursive: true });
  configureAllowedSenders(777, [777]);
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock("@grammyjs/auto-retry");
  vi.doUnmock("../src/updater.js");
  vi.doUnmock("../src/channels/telegram-update-offsets.js");
});

interface FakeBot {
  api: {
    sendMessage: ReturnType<typeof vi.fn>;
    setMyCommands: ReturnType<typeof vi.fn>;
    config: { use: ReturnType<typeof vi.fn> };
  };
  use: ReturnType<typeof vi.fn>;
  callbackQuery: ReturnType<typeof vi.fn>;
  command: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  catch: ReturnType<typeof vi.fn>;
}

interface StubAgent {
  chat: ReturnType<typeof vi.fn>;
  hasSession: ReturnType<typeof vi.fn>;
  resetSession: ReturnType<typeof vi.fn>;
  getAthleteState: ReturnType<typeof vi.fn>;
  confirmations: {
    peek: ReturnType<typeof vi.fn>;
    confirm: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };
}

interface StubReference {
  runSync: ReturnType<typeof vi.fn>;
  loadLatest: ReturnType<typeof vi.fn>;
}

interface BuildBotResult {
  bot: FakeBot;
  agent: StubAgent;
  reference: StubReference | undefined;
  drainPending: () => Promise<void>;
  autoRetry: ReturnType<typeof vi.fn>;
  shutdown: ReturnType<typeof vi.fn>;
}

async function buildBot(opts?: {
  workoutApprovals?: WorkoutApprovalChannel;
  reference?: StubReference;
  stop?: () => Promise<void>;
  setMyCommands?: () => Promise<unknown>;
}): Promise<BuildBotResult> {
  const bot: FakeBot = {
    api: {
      sendMessage: vi.fn(async () => undefined),
      setMyCommands: vi.fn(opts?.setMyCommands ?? (async () => true)),
      config: { use: vi.fn() },
    },
    use: vi.fn(),
    callbackQuery: vi.fn(),
    command: vi.fn(),
    on: vi.fn(),
    stop: vi.fn(opts?.stop ?? (async () => undefined)),
    catch: vi.fn(),
  };
  grammyFake.bot = () => bot;
  const autoRetry = vi.fn((options: unknown) => ({ options }));
  vi.doMock("@grammyjs/auto-retry", () => ({ autoRetry }));

  const agent: StubAgent = {
    chat: vi.fn(),
    hasSession: vi.fn(),
    resetSession: vi.fn(),
    getAthleteState: vi.fn(),
    confirmations: {
      peek: vi.fn(() => undefined),
      confirm: vi.fn(),
      cancel: vi.fn(),
      clear: vi.fn(),
    },
  };

  const { createTelegramBot } = await import("../src/channels/telegram.js");
  const { createNpmTelegramHost } = await import("../src/channels/npm-telegram-host.js");
  const shutdown = vi.fn(async () => undefined);
  const host = createNpmTelegramHost({
    shutdown,
    workoutApprovals: opts?.workoutApprovals,
    language: createNpmCoachLanguage(dataDir),
    binary: cyclingBinary,
    confirmations: agent.confirmations as never,
    dataDir,
    ...(opts?.reference === undefined ? {} : { reference: opts.reference as never }),
  });
  const { drainPending } = createTelegramBot({
    webhookPolicy: "delete-before-polling",
    token: "FAKE_TOKEN",
    engine: agent as never,
    host,
    dataDir,
  });

  await drainPending();
  return { bot, agent, reference: opts?.reference, drainPending, autoRetry, shutdown };
}

function getCommand(bot: FakeBot, name: string) {
  const call = bot.command.mock.calls.find((c: unknown[]) => c[0] === name);
  if (!call) throw new Error(`command ${name} not registered`);
  return call[1] as (ctx: unknown) => Promise<void>;
}

function getMessageText(bot: FakeBot) {
  const call = bot.on.mock.calls.find((c: unknown[]) => c[0] === "message:text");
  if (!call) throw new Error("message:text handler not registered");
  return call[1] as (ctx: unknown) => Promise<void>;
}

function loggedEvents(): Array<{ readonly level: string; readonly event: string }> {
  const path = join(dataDir, "logs", "log.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as { level: string; event: string });
}

function getCallbackQueryData(bot: FakeBot) {
  const handlers = bot.on.mock.calls
    .filter((c: unknown[]) => c[0] === "callback_query:data")
    .map((c: unknown[]) => c[1] as (ctx: unknown, next: () => Promise<void>) => Promise<void>);
  if (handlers.length === 0) throw new Error("callback_query:data handler not registered");
  return async (ctx: unknown): Promise<void> => {
    const run = async (index: number): Promise<void> => {
      const handler = handlers[index];
      if (handler === undefined) return;
      await handler(ctx, () => run(index + 1));
    };
    await run(0);
  };
}

function getBotCatch(bot: FakeBot) {
  const call = bot.catch.mock.calls[0];
  if (!call) throw new Error("bot.catch handler not registered");
  return call[0] as (botError: { error: unknown; ctx?: unknown }) => Promise<void>;
}

interface FakeCtx {
  chat: { id: number };
  from?: { id: number };
  match: string;
  message: { text: string; message_id?: number };
  reply: ReturnType<typeof vi.fn>;
  replyWithDocument: ReturnType<typeof vi.fn>;
  replyWithPhoto: ReturnType<typeof vi.fn>;
  replyWithChatAction: ReturnType<typeof vi.fn>;
}

function configureAllowedSenders(primaryOperator: number, allowFrom: number[]): void {
  writeFileSync(
    join(dataDir, "allowed-senders.json"),
    JSON.stringify({
      version: 1,
      dmPolicy: "allowlist",
      allowFrom: allowFrom.map(String),
      primaryOperator: String(primaryOperator),
      capturedAt: "1998-06-01T00:00:00.000Z",
      addedAt: Object.fromEntries(
        allowFrom.map((senderId) => [String(senderId), "1998-06-01T00:00:00.000Z"]),
      ),
    }),
    { mode: 0o600 },
  );
}

function makeCtx(overrides?: Partial<FakeCtx>): FakeCtx {
  return {
    chat: { id: 777 },
    from: { id: 777 },
    match: "",
    message: { text: "hi" },
    reply: vi.fn(async () => undefined),
    replyWithDocument: vi.fn(async () => undefined),
    replyWithPhoto: vi.fn(async () => undefined),
    replyWithChatAction: vi.fn(async () => true),
    ...overrides,
  };
}

function chartDocument(title = "Synthetic intervals"): WorkoutReviewDocument {
  return {
    introduction: "Review the complete proposal.",
    context: "Existing workouts kept: 1998-09-26 · Synthetic endurance",
    cards: [
      {
        kind: "plot",
        chart: {
          title,
          subtitle: "1998-09-24 · 15 min",
          axisLabel: "Effort · % FTP",
          startLabel: "0",
          endLabel: "15 min",
          unit: "percent_ftp",
          durationSeconds: 900,
          segments: [{ kind: "steady", durationSeconds: 900, target: 50 }],
        },
        caption: {
          blocks: [
            { kind: "heading", text: `${title} <easy> & steady` },
            { kind: "text", text: `${"Keep the recoveries easy. ".repeat(65)}FINAL INSTRUCTION` },
          ],
        },
      },
      {
        kind: "text",
        content: { blocks: [{ kind: "text", text: "Delete 1998-09-25 · Synthetic recovery" }] },
      },
    ],
    summary: "Add 1 · Edit 0 · Delete 1",
  };
}

function chartApprovals(document: WorkoutReviewDocument): WorkoutApprovalChannel {
  return {
    review: vi.fn<WorkoutApprovalChannel["review"]>(async () => ({
      handle: "review-1",
      text: "Terminal fallback",
      presentation: { kind: "cards", document },
    })),
    acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => ({
      kind: "approval",
      token: "synthetic_approval_123456",
      prompt: `${document.summary}\nApprove the complete set?`,
    })),
    resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
      kind: "completed",
      text: "Saved.",
    })),
    discard: vi.fn<WorkoutApprovalChannel["discard"]>(async () => {}),
  };
}

function rateLimitError(retryAfterSec?: number): unknown {
  if (retryAfterSec !== undefined) {
    return new APICallError({
      message: "rate limited",
      url: "https://example.invalid/api",
      requestBodyValues: {},
      statusCode: 429,
      responseHeaders: { "retry-after": String(retryAfterSec) },
    });
  }
  return new Error("rate limit");
}

function apiError(statusCode: number): unknown {
  return new APICallError({
    message: "api error",
    url: "https://example.invalid/api",
    requestBodyValues: {},
    statusCode,
  });
}

function replyTexts(ctx: FakeCtx): string[] {
  return ctx.reply.mock.calls.map((c: unknown[]) => String(c[0]));
}

function someReply(ctx: FakeCtx, needle: string): boolean {
  return replyTexts(ctx).some((t) => t.includes(needle));
}

describe("command registration", () => {
  it("keeps outbound retry to one bounded unambiguous 429 attempt", async () => {
    const { bot, autoRetry } = await buildBot();

    expect(autoRetry).toHaveBeenCalledWith({
      maxRetryAttempts: 1,
      maxDelaySeconds: 5,
      rethrowInternalServerErrors: true,
      rethrowHttpErrors: true,
    });
    expect(bot.api.config.use).toHaveBeenCalledWith({
      options: {
        maxRetryAttempts: 1,
        maxDelaySeconds: 5,
        rethrowInternalServerErrors: true,
        rethrowHttpErrors: true,
      },
    });
  });

  it("registers all 11 commands when reference is provided", async () => {
    const reference: StubReference = { runSync: vi.fn(), loadLatest: vi.fn() };
    const { bot } = await buildBot({ reference });
    const names = bot.command.mock.calls.map((c: unknown[]) => c[0]);
    expect(names).toEqual(
      expect.arrayContaining([
        "start",
        "plan",
        "workout",
        "status",
        "sync",
        "snapshot",
        "review",
        "feedback",
        "version",
        "whatsnew",
        "update",
      ]),
    );
    expect(bot.on).toHaveBeenCalledWith("message:text", expect.any(Function));
  });

  it("omits /sync and /snapshot when reference is undefined", async () => {
    const { bot } = await buildBot();
    const names = bot.command.mock.calls.map((c: unknown[]) => c[0]);
    expect(names).not.toContain("sync");
    expect(names).not.toContain("snapshot");
    for (const c of [
      "start",
      "plan",
      "workout",
      "status",
      "review",
      "feedback",
      "version",
      "whatsnew",
      "update",
    ]) {
      expect(names).toContain(c);
    }
  });
});

describe("agent-backed commands", () => {
  const messageFor: Record<string, string> = {
    plan: "/plan",
    workout: "/workout",
    status: "/status",
    review: "/review",
  };

  it.each(["plan", "workout", "status", "review"])(
    "%s: agent.chat success → response routed through sendLongMessage",
    async (name) => {
      const { bot, agent, drainPending } = await buildBot();
      agent.chat.mockResolvedValue({ text: "ok" });
      const ctx = makeCtx();
      await getCommand(bot, name)(ctx);
      await drainPending();
      expect(agent.chat).toHaveBeenCalledWith(
        expect.objectContaining({
          chatId: "telegram:777",
          message: messageFor[name],
        }),
        expect.any(Function),
      );
      const htmlReply = ctx.reply.mock.calls.find(
        (c: unknown[]) =>
          String(c[0]).includes("ok") &&
          (c[1] as { parse_mode?: string } | undefined)?.parse_mode === "HTML",
      );
      expect(htmlReply).toBeDefined();
    },
  );

  it.each(["plan", "workout", "status", "review"])(
    "%s: agent.chat throws non-rate-limit → apology, never silent",
    async (name) => {
      const { bot, agent, drainPending } = await buildBot();
      agent.chat.mockRejectedValue(new Error("boom"));
      const ctx = makeCtx();
      await getCommand(bot, name)(ctx);
      await drainPending();
      expect(someReply(ctx, "Sorry, something went wrong")).toBe(true);
      expect(ctx.reply.mock.calls.length).toBeGreaterThanOrEqual(1);
    },
  );

  it.each(["plan", "workout", "status", "review"])(
    "%s: agent.chat rate-limited → wait-time message",
    async (name) => {
      const { bot, agent, drainPending } = await buildBot();
      agent.chat.mockRejectedValue(rateLimitError(30));
      const ctx = makeCtx();
      await getCommand(bot, name)(ctx);
      await drainPending();
      expect(someReply(ctx, "Rate limited — please try again in ~30 seconds.")).toBe(true);
    },
  );

  it("review with args forwards the args in the chat message", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockResolvedValue({ text: "ok" });
    const ctx = makeCtx({ match: "2026-05-01" });
    await getCommand(bot, "review")(ctx);
    await drainPending();
    expect(agent.chat).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: "telegram:777",
        message: "/review 2026-05-01",
      }),
      expect.any(Function),
    );
    expect(someReply(ctx, "Reviewing your last session (2026-05-01)...")).toBe(true);
  });

  it("resolves the running CS anchor from a synced profile and passes it into chat", async () => {
    const reference: StubReference = {
      runSync: vi.fn(),
      loadLatest: vi.fn(() => ({
        athlete_profile: {
          sportSettings: [{ types: ["Run"], threshold_pace: 4.0, cs_confidence: "high" }],
        },
      })),
    };
    const { bot, agent, drainPending } = await buildBot({ reference });
    agent.chat.mockResolvedValue({ text: "ok" });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(agent.chat).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: "telegram:777",
        message: "/plan",
        turn: expect.objectContaining({
          resolvedCs: { criticalSpeedMps: 4.0, source: "platform", confidence: "high" },
          referenceProvenance: { garmin: false, nonGarmin: false, unknown: true },
        }),
      }),
      expect.any(Function),
    );
  });
});

describe("confirmation callbacks", () => {
  function callbackCtx(data: string) {
    return {
      chat: { id: 777 },
      callbackQuery: { data },
      answerCallbackQuery: vi.fn(async () => undefined),
      editMessageReplyMarkup: vi.fn(async () => undefined),
      reply: vi.fn(async () => undefined),
    };
  }

  it("renders a proposal keyboard after the turn reply", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockResolvedValue({ text: "I proposed it." });
    agent.confirmations.peek.mockReturnValue({ nonce: "server-nonce", summary: "Save plan" });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(ctx.reply).toHaveBeenCalledWith("Save plan", {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Confirm", callback_data: "cg:y:server-nonce" },
            { text: "Cancel", callback_data: "cg:n:server-nonce" },
          ],
        ],
      },
    });
  });

  it("offers only a cancel button for a workout result that cannot be approved", async () => {
    const token = "synthetic_dismissal_123456";
    const approvals: WorkoutApprovalChannel = {
      review: vi.fn<WorkoutApprovalChannel["review"]>(async () => ({
        handle: "blocked-1",
        text: "The calendar could not be verified.",
        presentation: { kind: "text" },
      })),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => ({
        token,
        kind: "dismiss",
        prompt: "Cancel the remaining changes?",
      })),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
        kind: "canceled",
        text: "The remaining changes were canceled.",
      })),
      discard: vi.fn<WorkoutApprovalChannel["discard"]>(async () => {}),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.chat.mockResolvedValue({ text: "Here is where things stand." });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(ctx.reply).toHaveBeenLastCalledWith("Cancel the remaining changes?", {
      reply_markup: {
        inline_keyboard: [[{ text: "Cancel", callback_data: `wc:cancel:${token}` }]],
      },
    });
  });

  it("discards old workout and tool approvals once /start resets the conversation", async () => {
    const approvals = chartApprovals(chartDocument());
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.resetSession.mockResolvedValue({ memoryFlushed: true });
    await getCommand(bot, "start")(makeCtx());
    await drainPending();
    expect(approvals.discard).toHaveBeenCalledWith({ chatId: "telegram:777" });
    expect(agent.confirmations.clear).toHaveBeenCalledWith("telegram:777");
    expect(vi.mocked(approvals.discard).mock.invocationCallOrder[0]).toBeGreaterThan(
      agent.resetSession.mock.invocationCallOrder[0] ?? Infinity,
    );
  });

  it("keeps workout and tool approvals when /start cannot reset the conversation", async () => {
    const approvals = chartApprovals(chartDocument());
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.resetSession.mockRejectedValue(new Error("Session store unavailable"));
    const ctx = makeCtx();
    await getCommand(bot, "start")(ctx);
    await drainPending();
    expect(approvals.discard).not.toHaveBeenCalled();
    expect(agent.confirmations.clear).not.toHaveBeenCalled();
    expect(String(ctx.reply.mock.calls.at(-1)?.[0])).toContain("Something went wrong resetting");
  });

  it("delivers every workout review chunk before enabling one approval", async () => {
    const token = "synthetic_approval_123456";
    const reviewText = Array.from(
      { length: 130 },
      (_, index) => `Workout ${index + 1}: Easy ride for 60 minutes at comfortable effort.`,
    ).join("\n");
    const ctx = makeCtx();
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn<WorkoutApprovalChannel["review"]>(async () => ({
        handle: "review-1",
        text: reviewText,
        presentation: { kind: "text" },
      })),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => {
        const delivered = ctx.reply.mock.calls.map((call) => call[0]).join("\n");
        expect(delivered).toContain("Workout 1:");
        expect(delivered).toContain("Workout 130:");
        expect(delivered).not.toContain(token);
        return { token, kind: "approval", prompt: "Approve all 130 changes?" };
      }),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
        kind: "completed",
        text: "All workouts saved.",
      })),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.chat.mockResolvedValue({ text: "Review your workouts below." });
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(approvals.acknowledgeDelivery).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenLastCalledWith(
      "Approve all 130 changes?",
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              { text: "Confirm", callback_data: `wc:approve:${token}` },
              { text: "Cancel", callback_data: `wc:cancel:${token}` },
            ],
          ],
        },
      }),
    );
  });

  it("delivers a real chart, every overflow instruction, and deletions before one batch approval", async () => {
    const document = chartDocument();
    const approvals = chartApprovals(document);
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.chat.mockResolvedValue({ text: "Review below." });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();

    expect(ctx.replyWithPhoto).toHaveBeenCalledOnce();
    const [file, options] = ctx.replyWithPhoto.mock.calls[0] ?? [];
    expect(file).toBeInstanceOf(grammyFake.InputFile);
    expect(Array.from(file.data.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(options.parse_mode).toBe("HTML");
    expect(options.caption).toContain("<b>Synthetic intervals &lt;easy&gt; &amp; steady</b>");
    expect(ctx.reply.mock.calls.map(([text]) => text).join("\n")).toContain("FINAL INSTRUCTION");
    const overflowIndex = ctx.reply.mock.calls.findIndex(([text]) =>
      text.includes("FINAL INSTRUCTION"),
    );
    const deleteIndex = ctx.reply.mock.calls.findIndex(([text]) =>
      text.includes("Delete 1998-09-25"),
    );
    const contextIndex = ctx.reply.mock.calls.findIndex(([text]) =>
      text.includes("Existing workouts kept:"),
    );
    expect(contextIndex).toBeGreaterThanOrEqual(0);
    const ackOrder = vi.mocked(approvals.acknowledgeDelivery).mock.invocationCallOrder[0];
    expect(ctx.replyWithPhoto.mock.invocationCallOrder[0]).toBeLessThan(ackOrder ?? 0);
    expect(ctx.reply.mock.invocationCallOrder[overflowIndex]).toBeLessThan(ackOrder ?? 0);
    expect(ctx.reply.mock.invocationCallOrder[deleteIndex]).toBeLessThan(ackOrder ?? 0);
    expect(ctx.reply.mock.invocationCallOrder[contextIndex]).toBeLessThan(ackOrder ?? 0);
    const controls = ctx.reply.mock.calls.filter(([, opts]) => opts?.reply_markup !== undefined);
    expect(controls).toHaveLength(1);
    expect(controls[0]?.[0]).toContain("Add 1 · Edit 0 · Delete 1");
    expect(
      ctx.reply.mock.calls.filter(([text]) => text.includes("Add 1 · Edit 0 · Delete 1")),
    ).toHaveLength(1);
    expect(ctx.reply.mock.invocationCallOrder.at(-1)).toBeGreaterThan(ackOrder ?? 0);
    expect(approvals.resolve).not.toHaveBeenCalled();
  });

  it.each(["photo", "overflow", "removal", "context"])(
    "does not arm or show approval if the %s part fails",
    async (failure) => {
      const approvals = chartApprovals(chartDocument());
      const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
      agent.chat.mockResolvedValue({ text: "Review below." });
      const ctx = makeCtx();
      if (failure === "photo")
        ctx.replyWithPhoto.mockRejectedValueOnce(new Error("Photo delivery failed"));
      else
        ctx.reply.mockImplementation(async (text) => {
          if (
            (failure === "overflow" && text.includes("FINAL INSTRUCTION")) ||
            (failure === "removal" && text.includes("Delete 1998-09-25")) ||
            (failure === "context" && text.includes("Existing workouts kept:"))
          )
            throw new Error("Message delivery failed");
        });
      await getCommand(bot, "plan")(ctx);
      await drainPending();
      expect(ctx.replyWithPhoto).toHaveBeenCalledOnce();
      if (failure !== "photo") {
        const marker =
          failure === "overflow"
            ? "FINAL INSTRUCTION"
            : failure === "context"
              ? "Existing workouts kept:"
              : "Delete 1998-09-25";
        expect(ctx.reply.mock.calls.some(([text]) => text.includes(marker))).toBe(true);
      }
      expect(approvals.acknowledgeDelivery).not.toHaveBeenCalled();
      expect(approvals.resolve).not.toHaveBeenCalled();
      expect(ctx.reply.mock.calls.some(([, opts]) => opts?.reply_markup !== undefined)).toBe(false);
    },
  );

  it("delivers complete text when a chart title cannot be rendered by the bundled font", async () => {
    const approvals = chartApprovals(chartDocument("جولة سهلة"));
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.chat.mockResolvedValue({ text: "Review below." });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(ctx.replyWithPhoto).not.toHaveBeenCalled();
    const delivered = ctx.reply.mock.calls.map(([text]) => text).join("\n");
    expect(delivered).toContain("جولة سهلة");
    expect(delivered).toContain("FINAL INSTRUCTION");
    expect(approvals.acknowledgeDelivery).toHaveBeenCalledOnce();
  });

  it("splits escaped workout captions without losing text or splitting surrogate pairs", () => {
    const text = `${"🚴".repeat(800)}<b>& final`;
    const parts = splitWorkoutCardContent({ blocks: [{ kind: "heading", text }] }, 1024);
    const decoded = parts.map((part) =>
      part
        .replace(/^<b>|<\/b>$/g, "")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&"),
    );
    expect(decoded.join("")).toBe(text);
    expect(
      decoded.every(
        (part) =>
          part.length <= 1024 &&
          ![...part].some(
            (character) => character.length === 1 && /[\uD800-\uDFFF]/u.test(character),
          ),
      ),
    ).toBe(true);
    expect(parts.every((part) => part.startsWith("<b>") && part.endsWith("</b>"))).toBe(true);
    const boundary = splitWorkoutCardContent(
      {
        blocks: [
          { kind: "text", text: "a".repeat(1021) },
          { kind: "text", text: "🚴" },
        ],
      },
      1024,
    );
    expect(boundary).toEqual(["a".repeat(1021), "🚴"]);
  });

  it("displays workout review and outcome markup as literal text", async () => {
    const text = "<b>ride</b> **easy** [target](https://example.com)";
    const escaped = "&lt;b&gt;ride&lt;/b&gt; **easy** [target](https://example.com)";
    const token = "synthetic_approval_123456";
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn<WorkoutApprovalChannel["review"]>(async () => ({
        handle: "review-1",
        text,
        presentation: { kind: "text" },
      })),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => ({
        token,
        kind: "approval",
        prompt: "Approve?",
      })),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({ kind: "completed", text })),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.chat.mockResolvedValue({ text: "Review below." });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(ctx.reply).toHaveBeenCalledWith(escaped, { parse_mode: "HTML" });
    const callback = callbackCtx(`wc:approve:${token}`);
    await getCallbackQueryData(bot)(callback);
    await drainPending();
    expect(callback.reply).toHaveBeenCalledWith(escaped, { parse_mode: "HTML" });
  });

  it("keeps workout approval inactive when a review chunk cannot be delivered", async () => {
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn<WorkoutApprovalChannel["review"]>(async () => ({
        handle: "review-1",
        text: "Workout review",
        presentation: { kind: "text" },
      })),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
        kind: "completed",
        text: "Done",
      })),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.chat.mockResolvedValue({ text: "Here is the proposal." });
    const ctx = makeCtx();
    ctx.reply
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Delivery failed"))
      .mockResolvedValue(undefined);
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(approvals.acknowledgeDelivery).not.toHaveBeenCalled();
    expect(approvals.resolve).not.toHaveBeenCalled();
  });

  it("routes workout callbacks separately from Plan confirmation and acknowledges before execution", async () => {
    const token = "synthetic_approval_123456";
    const ctx = callbackCtx(`wc:approve:${token}`);
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn(async () => null),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => {
        expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
        return { kind: "completed", text: "All changes saved." };
      }),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(approvals.resolve).toHaveBeenCalledWith({
      chatId: "telegram:777",
      language: "en",
      action: { kind: "approve", token },
    });
    expect(agent.confirmations.confirm).not.toHaveBeenCalled();
    expect(agent.chat).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith("All changes saved.", { parse_mode: "HTML" });
  });

  it.each<"intervals_delete_workout" | "intervals_update_workout">([
    "intervals_delete_workout",
    "intervals_update_workout",
  ])("shows the execution-time refusal for %s through the host callback", async (toolName) => {
    const { bot, agent, drainPending } = await buildBot();
    let category = "WORKOUT";
    const write = vi.fn();
    const client = {
      events: {
        get: vi.fn(async () => ({
          ok: true,
          value: {
            id: 42,
            name: "Synthetic workout",
            category,
            startDateLocal: "2999-01-02T00:00:00",
            tags: [COACH_EVENT_TAG],
          },
        })),
        update: write,
        delete: write,
      },
    } as unknown as IntervalsClient;
    const gate = new ConfirmationGate();
    const raw = createPureCoreIntervalsTools(
      client,
      "UTC",
      undefined,
      createPlatformCalendarMutations(client),
    )[toolName]!;
    const wrapped = gateMutatingTool(
      toolName,
      raw,
      createToolConfirmationPort({
        gate,
        summarizers: createProposalSummarizers({ intervals: client, tz: "UTC" }),
      }),
    );
    await wrapped.execute!({ eventId: 42, changes: { name: "Revised workout" } }, {
      experimental_context: createTurnContext({
        resolvedCs: null,
        chatId: "telegram:777",
        language: { language: "en", source: "default", locale: "en-GB" },
      }),
    } as never);
    const proposal = gate.peek("telegram:777")!;
    agent.confirmations.confirm.mockImplementation((chatId: string, nonce: string) =>
      gate.confirm(chatId, nonce),
    );
    category = "NOTE";
    const ctx = callbackCtx(`cg:y:${proposal.nonce}`);
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(write).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Nothing was changed"));
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("category NOTE"));
    expect(ctx.reply).not.toHaveBeenCalledWith(expect.stringContaining("Done"));
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(write).not.toHaveBeenCalled();
    expect(client.events.get).toHaveBeenCalledTimes(2);
  });

  it("acks then executes a matching confirmation", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.confirmations.confirm.mockResolvedValue({
      status: "executed",
      summary: "Delete workout",
      result: { deleted: true },
    });
    const ctx = callbackCtx("cg:y:server-nonce");
    await getCallbackQueryData(bot)(ctx);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    await drainPending();
    expect(agent.confirmations.confirm).toHaveBeenCalledWith(
      "telegram:777",
      "server-nonce",
      expect.objectContaining({ tag: "en" }),
    );
    expect(ctx.reply).toHaveBeenCalledWith("Done — Delete workout.");
  });

  it("logs a failed keyboard cleanup on a confirmation tap and still confirms", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.confirmations.confirm.mockResolvedValue({
      status: "executed",
      summary: "Delete workout",
      result: { deleted: true },
    });
    const ctx = callbackCtx("cg:y:server-nonce");
    ctx.editMessageReplyMarkup.mockRejectedValueOnce(new Error("message is not modified"));
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(loggedEvents()).toContainEqual(
      expect.objectContaining({ level: "warn", event: "keyboard_removal_failed" }),
    );
    expect(ctx.reply).toHaveBeenCalledWith("Done — Delete workout.");
  });

  it("logs a failed keyboard cleanup on a workout approval tap and still delivers the outcome", async () => {
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn(async () => null),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
        kind: "completed",
        text: "All changes saved.",
      })),
    };
    const { bot, drainPending } = await buildBot({ workoutApprovals: approvals });
    const ctx = callbackCtx("wc:approve:synthetic_approval_123456");
    ctx.editMessageReplyMarkup.mockRejectedValueOnce(new Error("message is not modified"));
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(loggedEvents()).toContainEqual(
      expect.objectContaining({ level: "warn", event: "keyboard_removal_failed" }),
    );
    expect(ctx.reply).toHaveBeenCalledWith("All changes saved.", { parse_mode: "HTML" });
  });

  it("cancels and maps unknown or expired proposals to safe copy", async () => {
    const { bot, agent, drainPending } = await buildBot();
    const handler = getCallbackQueryData(bot);
    agent.confirmations.cancel.mockReturnValue("canceled");
    const cancel = callbackCtx("cg:n:server-nonce");
    await handler(cancel);
    await drainPending();
    expect(cancel.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(cancel.reply).toHaveBeenCalledWith("Canceled — nothing was changed.");

    agent.confirmations.confirm.mockResolvedValue({ status: "expired" });
    const expired = callbackCtx("cg:y:old");
    await handler(expired);
    await drainPending();
    expect(expired.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(expired.reply).toHaveBeenCalledWith(
      "That proposal expired — ask me again and I'll re-propose.",
    );

    const unknown = callbackCtx("other:data");
    await handler(unknown);
    expect(unknown.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(agent.confirmations.confirm).toHaveBeenCalledTimes(1);
  });

  it("tells the athlete when a workout approval cannot be applied and keeps its buttons", async () => {
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn(async () => null),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => {
        throw new Error("calendar unavailable");
      }),
    };
    const { bot, drainPending } = await buildBot({ workoutApprovals: approvals });
    const ctx = callbackCtx("wc:approve:synthetic_approval_123456");
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(ctx.reply).toHaveBeenCalledWith("Sorry, something went wrong. Please try again.");
    expect(ctx.editMessageReplyMarkup).not.toHaveBeenCalled();
  });

  it("tells the athlete when a confirmation cannot be completed", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.confirmations.confirm.mockRejectedValue(new Error("gate unavailable"));
    const ctx = callbackCtx("cg:y:server-nonce");
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(ctx.reply).toHaveBeenCalledWith("Sorry, something went wrong. Please try again.");
  });

  it("applies a workout approval once when its button is tapped twice", async () => {
    const pending: Array<(outcome: { kind: "completed"; text: string }) => void> = [];
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn(async () => null),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(
        () =>
          new Promise((resolve) => {
            pending.push(resolve);
          }),
      ),
    };
    const { bot, drainPending } = await buildBot({ workoutApprovals: approvals });
    const first = callbackCtx("wc:approve:synthetic_approval_123456");
    const second = callbackCtx("wc:approve:synthetic_approval_123456");

    await getCallbackQueryData(bot)(first);
    await vi.waitFor(() => expect(approvals.resolve).toHaveBeenCalledOnce());
    await getCallbackQueryData(bot)(second);
    expect(approvals.resolve).toHaveBeenCalledOnce();
    expect(second.answerCallbackQuery).toHaveBeenCalledOnce();

    for (const finish of pending) finish({ kind: "completed", text: "All changes saved." });
    await drainPending();
    expect(first.reply).toHaveBeenCalledWith("All changes saved.", { parse_mode: "HTML" });
    expect(second.reply).not.toHaveBeenCalled();
  });

  it("holds old workout and confirmation taps until /start has cleared them", async () => {
    const order: string[] = [];
    let finishReset!: () => void;
    const resetGate = new Promise<void>((resolve) => {
      finishReset = resolve;
    });
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {
        order.push("discard");
      }),
      review: vi.fn(async () => null),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => {
        order.push("resolve");
        return { kind: "completed", text: "Old change applied." };
      }),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    agent.resetSession.mockImplementation(async () => {
      await resetGate;
      return { memoryFlushed: true };
    });
    agent.confirmations.clear.mockImplementation(async () => {
      order.push("clear");
    });
    agent.confirmations.confirm.mockImplementation(async () => {
      order.push("confirm");
      return { status: "expired" };
    });

    await getCommand(bot, "start")(makeCtx({ message: { text: "/start" } }));
    await getCallbackQueryData(bot)(callbackCtx("wc:approve:synthetic_approval_123456"));
    await getCallbackQueryData(bot)(callbackCtx("cg:y:server-nonce"));
    finishReset();
    await drainPending();

    expect(order.indexOf("discard")).toBeLessThan(order.indexOf("resolve"));
    expect(order.indexOf("clear")).toBeLessThan(order.indexOf("confirm"));
  });

  it("surfaces failed confirmations without exposing nonce mechanics", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.confirmations.confirm.mockResolvedValue({
      status: "failed",
      summary: "Save plan",
      message: "service unavailable",
    });
    const ctx = callbackCtx("cg:y:server-nonce");
    await getCallbackQueryData(bot)(ctx);
    await drainPending();
    expect(ctx.reply).toHaveBeenCalledWith("That didn't go through — service unavailable");
  });

  it("inherits update-offset dedupe so a duplicate callback resolves once", async () => {
    const { bot } = await buildBot();
    const dedupe = bot.use.mock.calls[2]?.[0] as
      | ((ctx: unknown, next: () => Promise<void>) => Promise<void>)
      | undefined;
    expect(dedupe).toBeDefined();
    const next = vi.fn(async () => undefined);
    const ctx = { update: { update_id: 9001 } };
    await dedupe!(ctx, next);
    await dedupe!(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("message:text — apology vs rate-limit fork", () => {
  it("agent.chat throw → apology (NOT silence)", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockRejectedValue(new Error("boom"));
    const ctx = makeCtx({ message: { text: "how's my form?" } });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "Sorry, something went wrong. Please try again.")).toBe(true);
    expect(ctx.reply.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("rate-limit with retry-after header → classified wait copy, no stale 'not processed' line", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockRejectedValue(rateLimitError(45));
    const ctx = makeCtx({ message: { text: "plan my week" } });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "Rate limited — please try again in ~45 seconds.")).toBe(true);
    expect(someReply(ctx, "was not processed")).toBe(false);
  });

  it("rate-limit without header → default 'about a minute' wait", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockRejectedValue(new Error("rate limit"));
    const ctx = makeCtx({ message: { text: "ride plan" } });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "about a minute")).toBe(true);
  });
});

describe("retry transformer / classified errors / delivery split", () => {
  it("createSecuredBot installs the auto-retry transformer exactly once", async () => {
    const { bot, autoRetry } = await buildBot();
    expect(autoRetry).toHaveBeenCalledTimes(1);
    expect(bot.api.config.use).toHaveBeenCalledTimes(2);
  });

  it("generation provider-auth error → provider-auth copy (NOT delivery copy, NOT genericReply)", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockRejectedValue(apiError(401));
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(
      someReply(ctx, "The model provider rejected the API key — check your provider credentials."),
    ).toBe(true);
    expect(someReply(ctx, "Telegram had trouble delivering")).toBe(false);
    expect(someReply(ctx, "Sorry, something went wrong generating your plan")).toBe(false);
  });

  it("generation refresh rejection gives the ChatGPT sign-in recovery path", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockRejectedValue({ refreshFailureReason: "reauth" });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(
      someReply(ctx, "Your ChatGPT sign-in is no longer valid. Sign in again to continue."),
    ).toBe(true);
    expect(someReply(ctx, "Sorry, something went wrong generating your plan")).toBe(false);
  });

  it("generation refresh rate limit retains the rate-limit copy", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockRejectedValue({
      refreshFailureReason: "rate_limit",
      retryAfterMs: 4_000,
    });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(someReply(ctx, "Rate limited — please try again in ~4 seconds.")).toBe(true);
  });

  it("generation unknown-kind error → caller genericReply (fallback only on unknown)", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockRejectedValue(new Error("???"));
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(
      someReply(ctx, "Sorry, something went wrong generating your plan. Please try again."),
    ).toBe(true);
  });

  it("generation refused by OpenRouter's data policy keeps the caller genericReply", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockRejectedValue({
      code: 404,
      message: "No endpoints found matching your data policy (Free model publication).",
    });
    const ctx = makeCtx();
    await getCommand(bot, "plan")(ctx);
    await drainPending();
    expect(
      someReply(ctx, "Sorry, something went wrong generating your plan. Please try again."),
    ).toBe(true);
  });

  it("generation succeeds but delivery rejects (non-parse) → delivery copy AND the answer is resendable", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockResolvedValue({ text: "the generated answer" });
    const ctx = makeCtx({ message: { text: "how's my form?" } });
    ctx.reply.mockImplementation(async (_text: string, options?: Record<string, unknown>) => {
      if (options?.parse_mode === "HTML") {
        throw new Error(
          "Call to 'sendMessage' failed! (403: Forbidden: bot was blocked by the user)",
        );
      }
      return undefined;
    });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "I generated the answer, but Telegram had trouble delivering it.")).toBe(
      true,
    );

    const ctx2 = makeCtx({ message: { text: "resend" } });
    await getMessageText(bot)(ctx2);
    await drainPending();
    expect(someReply(ctx2, "the generated answer")).toBe(true);
  });

  it("after a successful turn, 'resend' (and '  RESEND  ') re-emit the same answer without re-running agent.chat", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockResolvedValue({ text: "cached answer body" });
    const handler = getMessageText(bot);

    await handler(makeCtx({ message: { text: "how's my form?" } }));
    await drainPending();

    const ctx2 = makeCtx({ message: { text: "resend" } });
    await handler(ctx2);
    await drainPending();
    expect(someReply(ctx2, "cached answer body")).toBe(true);

    const ctx3 = makeCtx({ message: { text: "  RESEND  " } });
    await handler(ctx3);
    await drainPending();
    expect(someReply(ctx3, "cached answer body")).toBe(true);

    expect(agent.chat).toHaveBeenCalledTimes(1);
  });

  it("resends pending confirmation buttons along with the cached answer", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockResolvedValue({ text: "I proposed it." });
    agent.confirmations.peek.mockReturnValue({ nonce: "server-nonce", summary: "Save plan" });
    const ctx = makeCtx({ message: { text: "plan my week" } });
    ctx.reply.mockImplementation(async (_text: string, options?: Record<string, unknown>) => {
      if (options?.parse_mode === "HTML") throw new Error("Delivery failed");
      return undefined;
    });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(ctx.reply).not.toHaveBeenCalledWith("Save plan", expect.anything());

    const resend = makeCtx({ message: { text: "resend" } });
    await getMessageText(bot)(resend);
    await drainPending();
    expect(someReply(resend, "I proposed it.")).toBe(true);
    expect(resend.reply).toHaveBeenLastCalledWith("Save plan", {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Confirm", callback_data: "cg:y:server-nonce" },
            { text: "Cancel", callback_data: "cg:n:server-nonce" },
          ],
        ],
      },
    });
  });

  it("'resend' with no cached answer → guidance reply and NO agent.chat", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    const ctx = makeCtx({ message: { text: "resend" } });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "I don't have a recent answer to resend.")).toBe(true);
    expect(agent.chat).not.toHaveBeenCalled();
  });

  it.each(["review-1", null])(
    "resends durable workout content without a cached answer for handle %s",
    async (handle) => {
      const token = "synthetic_approval_123456";
      const approvals: WorkoutApprovalChannel = {
        discard: vi.fn(async () => {}),
        review: vi.fn<WorkoutApprovalChannel["review"]>(async () => ({
          handle,
          text: "Saved workout content",
          presentation: { kind: "text" },
        })),
        acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => ({
          token,
          kind: "approval",
          prompt: "Approve?",
        })),
        resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
          kind: "completed",
          text: "Done",
        })),
      };
      const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
      const ctx = makeCtx({ message: { text: "resend" } });
      await getMessageText(bot)(ctx);
      await drainPending();
      expect(someReply(ctx, "Saved workout content")).toBe(true);
      expect(someReply(ctx, "I don't have a recent answer to resend.")).toBe(false);
      expect(approvals.review).toHaveBeenCalledExactlyOnceWith({
        chatId: "telegram:777",
        language: "en",
        redisplay: true,
      });
      expect(agent.chat).not.toHaveBeenCalled();
      expect(approvals.resolve).not.toHaveBeenCalled();
      if (handle === null) {
        expect(approvals.acknowledgeDelivery).not.toHaveBeenCalled();
        expect(ctx.reply).toHaveBeenCalledOnce();
      } else {
        expect(ctx.reply).toHaveBeenLastCalledWith("Approve?", {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "Confirm", callback_data: `wc:approve:${token}` },
                { text: "Cancel", callback_data: `wc:cancel:${token}` },
              ],
            ],
          },
        });
      }
    },
  );

  it("reports missing resend content when neither an answer nor a workout review exists", async () => {
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn(async () => null),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
        kind: "completed",
        text: "Done",
      })),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    const ctx = makeCtx({ message: { text: "resend" } });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "I don't have a recent answer to resend.")).toBe(true);
    expect(ctx.reply).toHaveBeenCalledOnce();
    expect(approvals.acknowledgeDelivery).not.toHaveBeenCalled();
    expect(agent.chat).not.toHaveBeenCalled();
  });

  it("reports a failed durable review resend without missing guidance or approval controls", async () => {
    const approvals: WorkoutApprovalChannel = {
      discard: vi.fn(async () => {}),
      review: vi.fn<WorkoutApprovalChannel["review"]>(async () => ({
        handle: "review-1",
        text: "Saved workout content",
        presentation: { kind: "text" },
      })),
      acknowledgeDelivery: vi.fn<WorkoutApprovalChannel["acknowledgeDelivery"]>(async () => null),
      resolve: vi.fn<WorkoutApprovalChannel["resolve"]>(async () => ({
        kind: "completed",
        text: "Done",
      })),
    };
    const { bot, agent, drainPending } = await buildBot({ workoutApprovals: approvals });
    const ctx = makeCtx({ message: { text: "resend" } });
    ctx.reply.mockImplementation(async (_text, options) => {
      if (options?.parse_mode === "HTML") throw new Error("Delivery failed");
      return undefined;
    });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "I don't have a recent answer to resend.")).toBe(false);
    expect(someReply(ctx, "Telegram had trouble delivering it.")).toBe(true);
    expect(approvals.acknowledgeDelivery).not.toHaveBeenCalled();
    expect(approvals.resolve).not.toHaveBeenCalled();
    expect(agent.chat).not.toHaveBeenCalled();
  });

  it("threads the first delivered chunk to ctx.message.message_id; later chunks are unthreaded", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockResolvedValue({ text: "x".repeat(9000) });
    const ctx = makeCtx({ message: { text: "long please", message_id: 4242 } });
    await getMessageText(bot)(ctx);
    await drainPending();
    const htmlCalls = ctx.reply.mock.calls.filter(
      (c: unknown[]) => (c[1] as { parse_mode?: string } | undefined)?.parse_mode === "HTML",
    );
    expect(htmlCalls.length).toBeGreaterThan(1);
    expect((htmlCalls[0][1] as { reply_parameters?: unknown }).reply_parameters).toEqual({
      message_id: 4242,
      allow_sending_without_reply: true,
    });
    for (const c of htmlCalls.slice(1)) {
      expect((c[1] as { reply_parameters?: unknown }).reply_parameters).toBeUndefined();
    }
  });

  it("the stale 'was not processed (rate limited)… resend:' copy never appears", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockRejectedValue(rateLimitError(30));
    const ctx = makeCtx({ message: { text: "plan my week" } });
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(replyTexts(ctx).some((t) => t.includes("was not processed"))).toBe(false);
    expect(replyTexts(ctx).some((t) => t.includes("and resend:"))).toBe(false);
  });

  it("the captured bot.catch handler replies a neutral apology; a reply throw does not escape", async () => {
    const { bot } = await buildBot();
    const handler = getBotCatch(bot);

    const reply = vi.fn(async () => undefined);
    await expect(
      handler({ error: apiError(401), ctx: { chat: { id: 1 }, reply } }),
    ).resolves.toBeUndefined();
    expect(reply).toHaveBeenCalledWith("Sorry, something went wrong. Please try again.");

    const throwingReply = vi.fn(async () => {
      throw new Error("cannot reply");
    });
    await expect(
      handler({ error: new Error("boom"), ctx: { chat: { id: 1 }, reply: throwingReply } }),
    ).resolves.toBeUndefined();
  });
});

describe("typing-indicator heartbeat", () => {
  describe("in-flight pulses (integration)", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("pulses 'typing' immediately and again each interval while agent.chat is in flight", async () => {
      const { bot, agent, drainPending } = await buildBot();
      agent.hasSession.mockResolvedValue({ hasSession: true });
      let resolveChat!: (v: { text: string }) => void;
      agent.chat.mockReturnValue(
        new Promise<{ text: string }>((r) => {
          resolveChat = r;
        }),
      );
      const ctx = makeCtx({ message: { text: "how's my form?" } });

      await getMessageText(bot)(ctx);

      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.replyWithChatAction).toHaveBeenCalledWith("typing");
      const afterImmediate = ctx.replyWithChatAction.mock.calls.length;
      expect(afterImmediate).toBeGreaterThanOrEqual(1);

      await vi.advanceTimersByTimeAsync(TYPING_HEARTBEAT_MS);
      await vi.advanceTimersByTimeAsync(TYPING_HEARTBEAT_MS);
      expect(ctx.replyWithChatAction.mock.calls.length).toBeGreaterThanOrEqual(afterImmediate + 2);
      expect(TYPING_HEARTBEAT_MS).toBeLessThanOrEqual(5_000);

      resolveChat({ text: "done" });
      await drainPending();
    });

    it("stops the interval on normal completion — no further pulses", async () => {
      const { bot, agent, drainPending } = await buildBot();
      agent.hasSession.mockResolvedValue({ hasSession: true });
      let resolveChat!: (v: { text: string }) => void;
      agent.chat.mockReturnValue(
        new Promise<{ text: string }>((r) => {
          resolveChat = r;
        }),
      );
      const ctx = makeCtx({ message: { text: "how's my form?" } });

      await getMessageText(bot)(ctx);
      await vi.advanceTimersByTimeAsync(TYPING_HEARTBEAT_MS);

      resolveChat({ text: "the answer body" });
      await drainPending();
      expect(someReply(ctx, "the answer body")).toBe(true);

      const frozen = ctx.replyWithChatAction.mock.calls.length;
      await vi.advanceTimersByTimeAsync(TYPING_HEARTBEAT_MS * 5);
      expect(ctx.replyWithChatAction.mock.calls.length).toBe(frozen);
    });

    it("stops the interval on a generation error, and still fires the classified reply", async () => {
      const { bot, agent, drainPending } = await buildBot();
      agent.hasSession.mockResolvedValue({ hasSession: true });
      agent.chat.mockRejectedValue(rateLimitError(30));
      const ctx = makeCtx({ message: { text: "plan my week" } });

      await getMessageText(bot)(ctx);
      await drainPending();
      expect(someReply(ctx, "Rate limited — please try again in ~30 seconds.")).toBe(true);

      const frozen = ctx.replyWithChatAction.mock.calls.length;
      await vi.advanceTimersByTimeAsync(TYPING_HEARTBEAT_MS * 5);
      expect(ctx.replyWithChatAction.mock.calls.length).toBe(frozen);
    });

    it("a pulse that rejects on every call never affects the turn's reply path", async () => {
      const { bot, agent, drainPending } = await buildBot();
      agent.hasSession.mockResolvedValue({ hasSession: true });
      agent.chat.mockResolvedValue({ text: "the delivered answer" });
      const ctx = makeCtx({ message: { text: "how's my form?" } });
      ctx.replyWithChatAction.mockRejectedValue(new Error("chat action failed"));

      await getMessageText(bot)(ctx);
      await drainPending();

      expect(someReply(ctx, "the delivered answer")).toBe(true);
      const htmlReply = ctx.reply.mock.calls.find(
        (c: unknown[]) => (c[1] as { parse_mode?: string } | undefined)?.parse_mode === "HTML",
      );
      expect(htmlReply).toBeDefined();
    });
  });

  describe("startTypingHeartbeat (unit)", () => {
    it("a rejecting pulse routes to onError and never throws to the caller", async () => {
      const onError = vi.fn();
      const stop = startTypingHeartbeat(
        () => Promise.reject(new Error("pulse boom")),
        10_000,
        onError,
      );
      await new Promise((r) => setTimeout(r, 0));
      expect(onError).toHaveBeenCalledTimes(1);
      expect(() => stop()).not.toThrow();
    });

    it("surfaces a failing onError through stop instead of dropping it", async () => {
      const stop = startTypingHeartbeat(
        () => Promise.reject(new Error("pulse boom")),
        10_000,
        () => {
          throw new Error("handler boom");
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      await expect(stop()).rejects.toThrow("handler boom");
    });

    it("unrefs the interval on start and clears exactly that timer on stop", () => {
      const unref = vi.fn();
      const fakeTimer = { unref };
      const setIntervalSpy = vi.fn(() => fakeTimer);
      const clearIntervalSpy = vi.fn();
      vi.stubGlobal("setInterval", setIntervalSpy);
      vi.stubGlobal("clearInterval", clearIntervalSpy);
      try {
        const stop = startTypingHeartbeat(
          async () => undefined,
          TYPING_HEARTBEAT_MS,
          () => {},
        );
        expect(setIntervalSpy).toHaveBeenCalledTimes(1);
        expect(unref).toHaveBeenCalledTimes(1);
        expect(clearIntervalSpy).not.toHaveBeenCalled();

        stop();
        expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
        expect(clearIntervalSpy).toHaveBeenCalledWith(fakeTimer);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("skips beats while the previous pulse is still unsettled, then resumes once it settles", async () => {
      vi.useFakeTimers();
      try {
        let settle!: () => void;
        const pulse = vi.fn(
          () =>
            new Promise<void>((resolve) => {
              settle = resolve;
            }),
        );
        const stop = startTypingHeartbeat(pulse, 10_000, () => {});

        await vi.advanceTimersByTimeAsync(0);
        expect(pulse).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(10_000 * 3);
        expect(pulse).toHaveBeenCalledTimes(1);

        settle();
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(pulse).toHaveBeenCalledTimes(2);

        stop();
      } finally {
        vi.useRealTimers();
      }
    });

    it("stop returns the in-flight pulse settlement for generation drain", async () => {
      let settle!: () => void;
      const pulse = new Promise<void>((resolve) => {
        settle = resolve;
      });
      const stop = startTypingHeartbeat(
        () => pulse,
        10_000,
        () => {},
      );
      await Promise.resolve();

      let stopped = false;
      const stopping = stop().then(() => {
        stopped = true;
      });
      await Promise.resolve();
      expect(stopped).toBe(false);

      settle();
      await stopping;
      expect(stopped).toBe(true);
    });
  });
});

describe("message:text — greet / re-greet logic", () => {
  it("first message from a newcomer (no session) → WELCOME then chat", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: false });
    agent.chat.mockResolvedValue({ text: "reply text" });
    const ctx = makeCtx();
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(String(ctx.reply.mock.calls[0][0]).startsWith("Welcome to Cycling Coach!")).toBe(true);
    expect(someReply(ctx, "reply text")).toBe(true);
  });

  it("returning user after restart (hasSession true) is NOT re-greeted", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockResolvedValue({ text: "reply text" });
    const ctx = makeCtx();
    await getMessageText(bot)(ctx);
    await drainPending();
    expect(someReply(ctx, "Welcome to Cycling Coach!")).toBe(false);
  });

  it("second message in the same process is NOT re-greeted", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: false });
    agent.chat.mockResolvedValue({ text: "reply text" });
    const handler = getMessageText(bot);
    const ctx = makeCtx({ chat: { id: 775 } });
    await handler(ctx);
    await handler(ctx);
    await drainPending();
    const welcomeCount = replyTexts(ctx).filter((t) =>
      t.includes("Welcome to Cycling Coach!"),
    ).length;
    expect(welcomeCount).toBeLessThanOrEqual(1);
  });
});

describe("/snapshot — arg fallback", () => {
  it("no args → SNAPSHOT_HELP", async () => {
    const reference: StubReference = { runSync: vi.fn(), loadLatest: vi.fn() };
    const { bot } = await buildBot({ reference });
    const ctx = makeCtx({ match: "" });
    await getCommand(bot, "snapshot")(ctx);
    expect(someReply(ctx, "/snapshot raw")).toBe(true);
  });

  it("unknown subcommand → SNAPSHOT_HELP", async () => {
    const reference: StubReference = { runSync: vi.fn(), loadLatest: vi.fn() };
    const { bot } = await buildBot({ reference });
    const ctx = makeCtx({ match: "frobnicate" });
    await getCommand(bot, "snapshot")(ctx);
    expect(someReply(ctx, "/snapshot raw")).toBe(true);
  });

  it("'raw' with no synced data → 'hasn't synced yet' guidance", async () => {
    configureAllowedSenders(777, [777]);
    const reference: StubReference = { runSync: vi.fn(), loadLatest: vi.fn(() => null) };
    const { bot } = await buildBot({ reference });
    const ctx = makeCtx({ from: { id: 777 }, match: "raw" });
    await getCommand(bot, "snapshot")(ctx);
    expect(someReply(ctx, "hasn't synced yet")).toBe(true);
  });

  it("denies raw data to an allowed sender who is not the primary operator", async () => {
    configureAllowedSenders(777, [777, 888]);
    const reference: StubReference = { runSync: vi.fn(), loadLatest: vi.fn(() => null) };
    const { bot } = await buildBot({ reference });
    const ctx = makeCtx({ chat: { id: 888 }, from: { id: 888 }, match: "raw wellness" });

    await getCommand(bot, "snapshot")(ctx);

    expect(reference.loadLatest).not.toHaveBeenCalled();
    expect(someReply(ctx, "primary operator")).toBe(true);
    expect(ctx.replyWithDocument).not.toHaveBeenCalled();
  });
});

describe("/update — ordering invariant", () => {
  it("managed deploys reply with image-update guidance and skip npm self-update", async () => {
    vi.stubEnv("CYCLING_COACH_MANAGED_DEPLOY", "1");
    const checkForUpdate = vi.fn(async () => ({
      current: "2026.5.5",
      latest: "2026.5.10",
      updateAvailable: true,
    }));
    const selfUpdate = vi.fn();
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return {
        ...real,
        checkForUpdate,
        selfUpdate,
      };
    });

    const { bot } = await buildBot();
    const ctx = makeCtx();
    await getCommand(bot, "update")(ctx);

    expect(someReply(ctx, "container image")).toBe(true);
    expect(someReply(ctx, "GHCR image")).toBe(true);
    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(bot.stop).not.toHaveBeenCalled();
    expect(selfUpdate).not.toHaveBeenCalled();
  });

  it("REGRESSION: /update calls bot.stop() BEFORE selfUpdate (no infinite re-send loop)", async () => {
    const selfUpdate = vi.fn();
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return {
        ...real,
        checkForUpdate: vi.fn(async () => ({
          current: "2026.5.5",
          latest: "2026.5.10",
          updateAvailable: true,
        })),
        selfUpdate,
      };
    });

    let releaseStop!: () => void;
    const stopP = new Promise<void>((r) => {
      releaseStop = r;
    });
    const { bot } = await buildBot({ stop: () => stopP });
    const ctx = makeCtx();

    await getCommand(bot, "update")(ctx);

    expect(bot.stop).toHaveBeenCalled();
    expect(selfUpdate).not.toHaveBeenCalled();

    releaseStop();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    expect(selfUpdate).toHaveBeenCalledWith("cycling-coach", "2026.5.10");
    expect(bot.stop.mock.invocationCallOrder[0]).toBeLessThan(
      selfUpdate.mock.invocationCallOrder[0],
    );
  });

  it("no update available → 'latest version' reply, no stop/selfUpdate", async () => {
    const selfUpdate = vi.fn();
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return {
        ...real,
        checkForUpdate: vi.fn(async () => ({
          current: "2026.5.5",
          latest: "2026.5.5",
          updateAvailable: false,
        })),
        selfUpdate,
      };
    });
    const { bot } = await buildBot();
    const ctx = makeCtx();
    await getCommand(bot, "update")(ctx);
    expect(someReply(ctx, "latest version")).toBe(true);
    expect(someReply(ctx, "2026.5.5")).toBe(true);
    expect(bot.stop).not.toHaveBeenCalled();
    expect(selfUpdate).not.toHaveBeenCalled();
  });

  it("checkForUpdate returns null → 'Could not check' reply", async () => {
    const selfUpdate = vi.fn();
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return {
        ...real,
        checkForUpdate: vi.fn(async () => null),
        selfUpdate,
      };
    });
    const { bot } = await buildBot();
    const ctx = makeCtx();
    await getCommand(bot, "update")(ctx);
    expect(someReply(ctx, "Could not check for updates. Try again later.")).toBe(true);
    expect(selfUpdate).not.toHaveBeenCalled();
  });

  it("self-update marker write failure → safe retry copy, does NOT stop or self-update", async () => {
    const selfUpdate = vi.fn();
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return {
        ...real,
        checkForUpdate: vi.fn(async () => ({
          current: "2026.5.5",
          latest: "2026.5.10",
          updateAvailable: true,
        })),
        selfUpdate,
      };
    });
    vi.doMock("../src/channels/telegram-update-offsets.js", () => ({
      TelegramUpdateOffsetStore: class {
        shouldDispatch() {
          return true;
        }
        recordSelfUpdate() {
          throw new Error("marker write failed");
        }
      },
    }));

    const { bot } = await buildBot();
    const ctx = makeCtx();
    await getCommand(bot, "update")(ctx);

    expect(someReply(ctx, "Couldn't safely prepare the update just now")).toBe(true);
    expect(bot.stop).not.toHaveBeenCalled();
    expect(selfUpdate).not.toHaveBeenCalled();
  });
});

describe("/update — owner only, never strands the bot (TG-1)", () => {
  function mockAvailableUpdate(selfUpdate: ReturnType<typeof vi.fn>): ReturnType<typeof vi.fn> {
    const checkForUpdate = vi.fn(async () => ({
      current: "2026.5.5",
      latest: "2026.5.10",
      updateAvailable: true,
    }));
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return { ...real, checkForUpdate, selfUpdate };
    });
    return checkForUpdate;
  }

  it("refuses /update from an allowed sender who is not the bot owner", async () => {
    configureAllowedSenders(777, [777, 888]);
    const selfUpdate = vi.fn();
    const checkForUpdate = mockAvailableUpdate(selfUpdate);
    const { bot, shutdown } = await buildBot();
    const ctx = makeCtx({ chat: { id: 888 }, from: { id: 888 } });

    await getCommand(bot, "update")(ctx);

    expect(someReply(ctx, "Only the bot owner can install updates.")).toBe(true);
    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(bot.stop).not.toHaveBeenCalled();
    expect(selfUpdate).not.toHaveBeenCalled();
    expect(shutdown).not.toHaveBeenCalled();
  });

  it("tells the owner and shuts down cleanly when the install fails", async () => {
    const selfUpdate = vi.fn(() => {
      throw new Error("npm install failed");
    });
    mockAvailableUpdate(selfUpdate);
    const { bot, shutdown } = await buildBot();
    const ctx = makeCtx();

    await getCommand(bot, "update")(ctx);
    await vi.waitFor(() => expect(shutdown).toHaveBeenCalledTimes(1));

    const failureReply = ctx.reply.mock.calls.findIndex((call: unknown[]) =>
      String(call[0]).includes("Update failed. Please run"),
    );
    expect(failureReply).toBeGreaterThanOrEqual(0);
    expect(someReply(ctx, "cycling-coach@2026.5.10")).toBe(true);
    expect(ctx.reply.mock.invocationCallOrder[failureReply]).toBeLessThan(
      shutdown.mock.invocationCallOrder[0],
    );
  });

  it("shuts down cleanly after a successful install", async () => {
    const selfUpdate = vi.fn();
    mockAvailableUpdate(selfUpdate);
    const { bot, shutdown } = await buildBot();
    const ctx = makeCtx();

    await getCommand(bot, "update")(ctx);
    await vi.waitFor(() => expect(shutdown).toHaveBeenCalledTimes(1));

    expect(selfUpdate).toHaveBeenCalledWith("cycling-coach", "2026.5.10");
    expect(selfUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      shutdown.mock.invocationCallOrder[0],
    );
    expect(someReply(ctx, "Update failed")).toBe(false);
  });
});

describe("revoked sender gets no buffered or in-flight turn (ACC-6)", () => {
  function revokeSender888(): void {
    configureAllowedSenders(777, [777]);
  }

  function ctxFrom888(): FakeCtx {
    return makeCtx({
      chat: { id: 888 },
      from: { id: 888 },
      message: { text: "how did my ride go?" },
    });
  }

  it("drops a buffered message when its sender is removed before the coach runs", async () => {
    configureAllowedSenders(777, [777, 888]);
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockResolvedValue({ text: "private coaching reply" });
    const ctx = ctxFrom888();

    await getMessageText(bot)(ctx);
    revokeSender888();
    await drainPending();

    expect(agent.chat).not.toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it("withholds the reply when the sender is removed while the coach is answering", async () => {
    configureAllowedSenders(777, [777, 888]);
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    let answer!: (response: { text: string }) => void;
    agent.chat.mockReturnValue(
      new Promise<{ text: string }>((resolve) => {
        answer = resolve;
      }),
    );
    const ctx = ctxFrom888();

    await getMessageText(bot)(ctx);
    const drained = drainPending();
    await vi.waitFor(() => expect(agent.chat).toHaveBeenCalledTimes(1));
    revokeSender888();
    answer({ text: "private coaching reply" });
    await drained;

    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it("still answers a sender who stays allowed", async () => {
    configureAllowedSenders(777, [777, 888]);
    const { bot, agent, drainPending } = await buildBot();
    agent.hasSession.mockResolvedValue({ hasSession: true });
    agent.chat.mockResolvedValue({ text: "coaching reply" });
    const ctx = ctxFrom888();

    await getMessageText(bot)(ctx);
    await drainPending();

    expect(agent.chat).toHaveBeenCalledTimes(1);
    expect(someReply(ctx, "coaching reply")).toBe(true);
  });
});

describe("feedback command", () => {
  const id = "a1b2c3d4-e5f6-4789-a012-3456789abcde";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs the note and confirms without calling the coach", async () => {
    const request = vi.fn<(url: string, init: RequestInit) => Promise<{ status: number }>>(
      async () => ({ status: 204 }),
    );
    vi.stubGlobal("fetch", request);
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(id);
    const { bot, agent } = await buildBot();
    const ctx = makeCtx({ match: "  the watts look high  " });
    await getCommand(bot, "feedback")(ctx);
    expect(agent.chat).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      channel: "telegram",
      id,
      text: "the watts look high",
    });
    expect(someReply(ctx, "Thanks — we received your note.")).toBe(true);
  });

  it("shows usage when the note is missing", async () => {
    const request = vi.fn(async () => ({ status: 204 }));
    vi.stubGlobal("fetch", request);
    const { bot, agent } = await buildBot();
    const ctx = makeCtx({ match: "   " });
    await getCommand(bot, "feedback")(ctx);
    expect(agent.chat).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(someReply(ctx, "Send /feedback followed by your note.")).toBe(true);
  });

  it("keeps an overlong note and does not POST", async () => {
    const request = vi.fn(async () => ({ status: 204 }));
    vi.stubGlobal("fetch", request);
    const { bot } = await buildBot();
    const ctx = makeCtx({ match: "x".repeat(4001) });
    await getCommand(bot, "feedback")(ctx);
    expect(request).not.toHaveBeenCalled();
    expect(someReply(ctx, "Keep your note to 4000 characters or fewer.")).toBe(true);
  });

  it("says the note did not send when the mailbox is down", async () => {
    const request = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", request);
    const { bot } = await buildBot();
    const ctx = makeCtx({ match: "the watts look high" });
    await getCommand(bot, "feedback")(ctx);
    expect(someReply(ctx, "Couldn't send that note.")).toBe(true);
  });
});

describe("version / whatsnew / sync", () => {
  it("/version → displayName + version", async () => {
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return {
        ...real,
        getCurrentVersion: vi.fn(() => "2026.5.5"),
      };
    });
    const { bot } = await buildBot();
    const ctx = makeCtx();
    await getCommand(bot, "version")(ctx);
    expect(someReply(ctx, "Cycling Coach")).toBe(true);
    expect(someReply(ctx, "2026.5.5")).toBe(true);
  });

  it("/whatsnew: checkForUpdate null → npm-unreachable reply", async () => {
    vi.doMock("../src/updater.js", async () => {
      const real = await vi.importActual<typeof import("../src/updater.js")>("../src/updater.js");
      return {
        ...real,
        checkForUpdate: vi.fn(async () => null),
      };
    });
    const { bot } = await buildBot();
    const ctx = makeCtx();
    await getCommand(bot, "whatsnew")(ctx);
    expect(someReply(ctx, "Couldn't reach npm")).toBe(true);
  });

  it("/sync success → runSync called and reply sent", async () => {
    const reference: StubReference = {
      runSync: vi.fn(async () => ({
        kind: "ran",
        lastSyncAt: "1998-05-09T14:23:00.000Z",
        refreshed: ["latest", "history"],
      })),
      loadLatest: vi.fn(),
    };
    const { bot, drainPending } = await buildBot({ reference });
    const ctx = makeCtx();
    await getCommand(bot, "sync")(ctx);
    await drainPending();
    expect(reference.runSync).toHaveBeenCalledWith({ chatId: "telegram:777" });
    expect(someReply(ctx, "Syncing training data from intervals.icu...")).toBe(true);
    expect(someReply(ctx, "Sync")).toBe(true);
  });

  it("/sync throw → 'something went wrong syncing' apology", async () => {
    const reference: StubReference = {
      runSync: vi.fn(async () => {
        throw new Error("boom");
      }),
      loadLatest: vi.fn(),
    };
    const { bot, drainPending } = await buildBot({ reference });
    const ctx = makeCtx();
    await getCommand(bot, "sync")(ctx);
    await drainPending();
    expect(someReply(ctx, "something went wrong syncing")).toBe(true);
  });
});

describe("long replies chunk via sendLongMessage", () => {
  it("a >4096-char agent reply arrives as multiple HTML chunks", async () => {
    const { bot, agent, drainPending } = await buildBot();
    agent.chat.mockResolvedValue({ text: "x".repeat(9000) });
    const ctx = makeCtx();
    await getCommand(bot, "status")(ctx);
    await drainPending();
    const htmlChunks = ctx.reply.mock.calls.filter(
      (c: unknown[]) => (c[1] as { parse_mode?: string } | undefined)?.parse_mode === "HTML",
    );
    expect(htmlChunks.length).toBeGreaterThan(1);
  });
});

function menuCommands(bot: FakeBot): { command: string; description: string }[] {
  const call = bot.api.setMyCommands.mock.calls[0];
  if (!call) throw new Error("setMyCommands not called");
  return call[0] as { command: string; description: string }[];
}

describe("command menu (setMyCommands)", () => {
  it("is called once at construction, with descriptions matching the WELCOME one-liners", async () => {
    const reference: StubReference = { runSync: vi.fn(), loadLatest: vi.fn() };
    const { bot } = await buildBot({ reference });
    expect(bot.api.setMyCommands).toHaveBeenCalledTimes(16);
    expect(menuCommands(bot)).toEqual(
      expect.arrayContaining([
        { command: "start", description: "Start a fresh session" },
        { command: "plan", description: "Generate a training plan" },
        { command: "workout", description: "Get today's workout" },
        { command: "status", description: "Check current fitness, fatigue, and form" },
        { command: "review", description: "Review your last session" },
        { command: "feedback", description: "Send a note to the Enduragent authors" },
        { command: "version", description: "Show current version" },
        { command: "whatsnew", description: "See what changed in the latest version" },
        { command: "update", description: "Check for and install updates" },
      ]),
    );
  });

  it("includes /sync and /start when reference is provided; never /snapshot", async () => {
    const reference: StubReference = { runSync: vi.fn(), loadLatest: vi.fn() };
    const { bot } = await buildBot({ reference });
    const names = menuCommands(bot).map((c) => c.command);
    expect(names).toContain("sync");
    expect(names).toContain("start");
    expect(names).not.toContain("snapshot");
  });

  it("omits /sync when reference is undefined", async () => {
    const { bot } = await buildBot();
    const names = menuCommands(bot).map((c) => c.command);
    expect(names).not.toContain("sync");
    expect(names).not.toContain("snapshot");
    for (const c of [
      "start",
      "plan",
      "workout",
      "status",
      "review",
      "feedback",
      "version",
      "whatsnew",
      "update",
    ]) {
      expect(names).toContain(c);
    }
  });

  it("a setMyCommands rejection at startup is swallowed (construction does not throw)", async () => {
    await expect(
      buildBot({
        setMyCommands: async () => {
          throw new Error("telegram down");
        },
      }),
    ).resolves.toBeDefined();
  });
});
