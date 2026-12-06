import { telegramReleaseMessage, telegramWelcomeText } from "./telegram-copy.js";
import { languageKeyboard, parseLanguageCallback } from "./telegram-language-menu.js";
import { dispatchNewUpdates } from "./telegram-command-usage.js";
import { GrammyError, InputFile, type Bot } from "grammy";
import {
  ATHLETE_FEEDBACK_MAX_TEXT_CHARS,
  prepareFeedbackText,
  submitFeedback,
  type CoachEngine,
} from "@enduragent/coach-contract";
import { describeLanguage, msg, normalizeLocaleHint, type Message } from "@enduragent/i18n";
import { messageFromWire, type Phrasebook } from "@enduragent/i18n/messages";
import {
  registerTelegramCommandMenus,
  registerTelegramChatCommandMenu,
} from "./telegram-command-menu.js";
import { classifyAgentError } from "../agent/error-classify.js";
import { TelegramUpdateOffsetStore } from "./telegram-update-offsets.js";
import { sendSnapshotOutput } from "../reference/sync/send-snapshot.js";
import { createSubsystemLogger } from "../logging/index.js";
import { formatConfirmOutcome } from "../agent/confirmation-gate.js";
import {
  TelegramWorkLedger,
  type TelegramWorkLedgerSnapshot,
  type TelegramWorkScope,
} from "./telegram-work-ledger.js";
import type { TelegramHostCapabilities, TelegramInvocationReservation } from "./telegram-host.js";
import { deliverWorkoutReview, parseWorkoutCallback } from "./workout-approval.js";
import { deliverTelegramWorkoutReview } from "./telegram-workout-review.js";
import { startTypingHeartbeat, TYPING_HEARTBEAT_MS } from "./telegram-typing.js";
import { createRateLimitRetryingBot } from "./telegram-transport.js";
import { sendLongMessage } from "./telegram-html.js";

export { chunkHtml, markdownToTelegramHtml, sendLongMessage } from "./telegram-html.js";

export const CHAT_COALESCE_MS = 1_500;

const RESEND_TTL_MS = 30 * 60_000;
const RESEND_MAX_ENTRIES = 1000;
const RESEND_KEYWORD = "resend";

const DELIVERY_FAILURE_HINT = msg("telegram.error.delivery", {
  keyword: RESEND_KEYWORD,
  service: "Telegram",
});

const GENERIC_TRANSPORT_APOLOGY = msg("telegram.error.transport");

const SELF_UPDATE_MARKER_FAILURE = msg("telegram.update.prepareFailed", { command: "/update" });

const RESET_CAVEAT_NOTE = msg("telegram.session.resetCaveat");

const SNAPSHOT_HELP = msg("telegram.snapshot.help", {
  raw: "/snapshot raw [section]",
  help: "/snapshot help",
  command: "/snapshot",
  rawCommand: "/snapshot raw",
  file: "latest.json",
});

function createSecuredBot(opts: {
  token: string;
  access: TelegramHostCapabilities["access"];
  webhookPolicy: TelegramWebhookPolicy;
  ledger: TelegramWorkLedger;
  onPollingSuccess?: () => void;
  onPollingFailure?: () => void;
}): { readonly bot: Bot; readonly prepareStart: () => void } {
  const bot = createRateLimitRetryingBot(opts.token, process.env);
  let suppressImplicitWebhookDeletion = false;

  if (opts.webhookPolicy === "preserve") {
    bot.api.config.use((previous, method, payload, signal) => {
      if (suppressImplicitWebhookDeletion && method === "deleteWebhook") {
        suppressImplicitWebhookDeletion = false;
        return Promise.resolve({ ok: true, result: true }) as ReturnType<typeof previous>;
      }
      return previous(method, payload, signal);
    });
  }

  if (opts.onPollingSuccess !== undefined || opts.onPollingFailure !== undefined) {
    bot.api.config.use(async (previous, method, payload, signal) => {
      if (method !== "getUpdates") return previous(method, payload, signal);
      try {
        const result = await previous(method, payload, signal);
        opts.onPollingSuccess?.();
        return result;
      } catch (error) {
        opts.onPollingFailure?.();
        throw error;
      }
    });
  }

  bot.api.config.use((previous, method, payload, signal) =>
    opts.ledger.track(() => previous(method, payload, signal)),
  );

  bot.use((_ctx, next) => opts.ledger.trackUpdate(() => Promise.resolve().then(next)));
  bot.use(opts.access.middleware);

  return {
    bot,
    prepareStart: () => {
      suppressImplicitWebhookDeletion = opts.webhookPolicy === "preserve";
    },
  };
}

export type TelegramWebhookPolicy = "delete-before-polling" | "preserve";

export interface TelegramDrainSnapshot {
  wait(): Promise<void>;
}

export interface TelegramChannelRuntime {
  start(): Promise<void>;
  stop(): Promise<void>;
  captureDrain(): TelegramDrainSnapshot;
  drainPending(): Promise<void>;
  sendMessage(chatId: string | number, text: string): Promise<unknown>;
}

export interface CreateTelegramChannelInput {
  readonly token: string;
  readonly webhookPolicy: TelegramWebhookPolicy;
  readonly engine: CoachEngine;
  readonly host: TelegramHostCapabilities;
  readonly dataDir: string;
  readonly onStart?: () => void;
  readonly onPollingSuccess?: () => void;
  readonly onPollingFailure?: () => void;
}

export function createTelegramBot(input: CreateTelegramChannelInput): TelegramChannelRuntime {
  const ledger = new TelegramWorkLedger();
  const { bot, prepareStart } = createSecuredBot({
    token: input.token,
    access: input.host.access,
    webhookPolicy: input.webhookPolicy,
    ledger,
    onPollingSuccess: input.onPollingSuccess,
    onPollingFailure: input.onPollingFailure,
  });
  const { engine, host } = input;
  const { dataDir } = input;
  const phrasebookForContext = (ctx: {
    chat?: { id: number };
    message?: { text?: string };
    from?: { language_code?: string };
  }): Promise<Phrasebook> =>
    host.language.phrasebookFor({
      chatId: ctx.chat === undefined ? undefined : `telegram:${ctx.chat.id}`,
      athleteText: ctx.message?.text,
      ...(ctx.from?.language_code === undefined
        ? {}
        : {
            surfaceHint: {
              language: normalizeLocaleHint(ctx.from.language_code),
              locale: ctx.from.language_code,
            },
          }),
    });
  const releaseText = (book: Phrasebook, value: string | Message): string => {
    const message = telegramReleaseMessage(value);
    return typeof message === "string" ? message : book.say(message);
  };
  const registerChatMenu = (chatId: number, book: Phrasebook, automatic: boolean): Promise<void> =>
    registerTelegramChatCommandMenu({
      api: bot.api,
      dataDir,
      token: input.token,
      chatId,
      book,
      automatic,
      syncEnabled: host.operations !== undefined,
      updateDescription: telegramReleaseMessage(host.release.updateDescription),
    }).catch((error) => log.error("set_chat_commands_failed", error, {}));
  const welcomeFor = (book: Phrasebook): string =>
    telegramWelcomeText(
      book,
      releaseText(book, host.release.updateDescription),
      host.usage?.sharing() === true,
    );
  const log = createSubsystemLogger("telegram", dataDir);
  const greeted = new Set<number>();
  const greetingChecks = new Map<number, Promise<void>>();
  const senderIdOf = (ctx: { readonly from?: { readonly id: number } }): string | undefined =>
    ctx.from === undefined ? undefined : String(ctx.from.id);
  const reserveInvocation = (chatId: string): TelegramInvocationReservation =>
    host.invocations?.reserve(chatId) ?? {
      run: (operation) => operation(),
      cancel: () => undefined,
    };
  const acknowledgeBeforeInvocation = async (
    reservation: TelegramInvocationReservation,
    acknowledge: () => Promise<unknown>,
  ): Promise<void> => {
    try {
      await acknowledge();
    } catch (error) {
      reservation.cancel();
      throw error;
    }
  };

  const offsets = new TelegramUpdateOffsetStore(dataDir, input.token);

  const resendCache = new Map<string, { answer: string; expires: number }>();
  const writeResend = (chatId: string, answer: string): void => {
    const now = Date.now();
    for (const [key, entry] of resendCache) {
      if (entry.expires <= now) resendCache.delete(key);
    }
    resendCache.delete(chatId);
    resendCache.set(chatId, { answer, expires: now + RESEND_TTL_MS });
    while (resendCache.size > RESEND_MAX_ENTRIES) {
      const oldest = resendCache.keys().next().value;
      if (oldest === undefined) break;
      resendCache.delete(oldest);
    }
  };
  const readResend = (chatId: string): string | undefined => {
    const entry = resendCache.get(chatId);
    if (!entry) return undefined;
    if (entry.expires <= Date.now()) {
      resendCache.delete(chatId);
      return undefined;
    }
    return entry.answer;
  };

  const engineStartTails = new Map<string, Promise<void>>();
  const enqueueEngineStart = <T>(
    chatId: string,
    begin: () => { readonly result: Promise<T> } | Promise<{ readonly result: Promise<T> }>,
  ): Promise<T> => {
    const predecessor = engineStartTails.get(chatId);
    let started: Promise<{ readonly result: Promise<T> }>;
    if (predecessor === undefined) {
      try {
        started = Promise.resolve(begin());
      } catch (error) {
        started = Promise.reject(error);
      }
    } else {
      started = predecessor.then(begin);
    }
    const tail = Promise.allSettled([started]).then(() => undefined);
    engineStartTails.set(chatId, tail);
    void tail.then(() => {
      if (engineStartTails.get(chatId) === tail) engineStartTails.delete(chatId);
    });
    return started.then(({ result }) => result);
  };
  const removeKeyboard = async (
    ctx: { readonly editMessageReplyMarkup: () => Promise<unknown> },
    chatId: string,
  ): Promise<void> => {
    try {
      await ctx.editMessageReplyMarkup();
    } catch (err) {
      log.warn("keyboard_removal_failed", err, { chatId });
    }
  };
  const dispatch = (work: () => Promise<void>): void => {
    void ledger.track(async () => {
      try {
        await work();
      } catch (err) {
        log.error("dispatch_failed", err, {});
      }
    });
  };
  interface ChatBuffer {
    fragments: string[];
    athleteText: string;
    scope: TelegramWorkScope;
    reservation: TelegramInvocationReservation;
    reply: (text: string, options?: Record<string, unknown>) => Promise<unknown>;
    replyWithPhoto: (photo: InputFile, options?: Record<string, unknown>) => Promise<unknown>;
    replyWithChatAction: (action: "typing") => Promise<unknown>;
    replyToMessageId?: number;
    phrasebook: Phrasebook;
    from?: { language_code?: string };
    senderId: string | undefined;
    timer: ReturnType<typeof setTimeout>;
  }
  const chatBuffers = new Map<number, ChatBuffer>();

  const reserveMessageInvocation = (chatId: number): TelegramInvocationReservation => {
    const buffered = chatBuffers.get(chatId)?.reservation;
    if (buffered !== undefined) return buffered;
    return reserveInvocation(`telegram:${chatId}`);
  };

  const flushSnapshotBuffers = (snapshot: TelegramWorkLedgerSnapshot): void => {
    for (const [chatId, buffer] of chatBuffers) {
      if (snapshot.includes(buffer.scope)) flushBufferedChat(chatId);
    }
  };

  const waitForSnapshot = async (snapshot: TelegramWorkLedgerSnapshot): Promise<void> => {
    while (true) {
      flushSnapshotBuffers(snapshot);
      await snapshot.wait();
      const hasCapturedBuffer = [...chatBuffers.values()].some((buffer) =>
        snapshot.includes(buffer.scope),
      );
      if (!hasCapturedBuffer) {
        snapshot.release();
        return;
      }
    }
  };

  const captureDrain = (): TelegramDrainSnapshot => {
    const snapshot = ledger.captureSealedGenerations();
    flushSnapshotBuffers(snapshot);
    return { wait: () => waitForSnapshot(snapshot) };
  };

  const stopPolling = (): Promise<void> =>
    ledger.stopCurrentGeneration(async () => {
      try {
        await bot.stop();
      } catch (error) {
        if (bot.isRunning()) throw error;
      }
    });

  const drainPending = async (): Promise<void> => {
    while (true) {
      const snapshot = ledger.captureAllGenerations();
      flushSnapshotBuffers(snapshot);
      await waitForSnapshot(snapshot);
      if (chatBuffers.size === 0) return;
    }
  };

  void ledger
    .track(() =>
      registerTelegramCommandMenus({
        api: bot.api,
        dataDir,
        token: input.token,
        syncEnabled: host.operations !== undefined,
        updateDescription: telegramReleaseMessage(host.release.updateDescription),
      }),
    )
    .catch((err) => log.error("set_commands_failed", err, {}));

  function runTurn(opts: {
    ctx: {
      from?: { language_code?: string };
      reply: (text: string, options?: Record<string, unknown>) => Promise<unknown>;
      replyWithPhoto: (photo: InputFile, options?: Record<string, unknown>) => Promise<unknown>;
      replyWithChatAction: (action: "typing") => Promise<unknown>;
    };
    command: string;
    chatId: string;
    message: string;
    athleteText?: string;
    genericReply: Message;
    phrasebook: Phrasebook;
    reservation: TelegramInvocationReservation;
    senderId: string | undefined;
    greetingChatId?: number;
    replyToMessageId?: number;
  }): void {
    const { senderId } = opts;
    if (senderId === undefined) {
      opts.reservation.cancel();
      log.warn("turn_dropped_no_sender", undefined, {
        command: opts.command,
        chatId: opts.chatId,
      });
      return;
    }
    if (opts.command === "chat") host.usage?.recorder.record({ name: "message_sent" });
    dispatch(async () => {
      const phrasebook = opts.phrasebook;
      const stopHeartbeat = startTypingHeartbeat(
        () => opts.ctx.replyWithChatAction("typing"),
        TYPING_HEARTBEAT_MS,
        () => log.debug("typing_heartbeat_failed", { command: opts.command, chatId: opts.chatId }),
      );
      let response: string | undefined;
      try {
        response = await opts.reservation.run(async () => {
          if (!(await host.authorization.isAllowedSender({ senderId }))) return undefined;
          if (opts.greetingChatId !== undefined) {
            await ensureGreeting(
              { chat: { id: opts.greetingChatId }, reply: opts.ctx.reply },
              phrasebook,
            );
          }
          let fixedMessage: { key: string; vars?: Record<string, string | number> } | undefined;
          const request = { chatId: opts.chatId, message: opts.message };
          const chatResponse = await enqueueEngineStart(opts.chatId, async () => {
            const turn = await host.operations?.resolveTurnContext();
            const { language, source: languageSource } = await host.language.resolveFor({
              chatId: opts.chatId,
              athleteText: opts.athleteText ?? opts.message,
              ...(opts.ctx.from?.language_code === undefined
                ? {}
                : {
                    surfaceHint: {
                      language: normalizeLocaleHint(opts.ctx.from.language_code),
                      locale: opts.ctx.from.language_code,
                    },
                  }),
            });
            return {
              result: engine.chat(
                { ...request, turn: { ...turn, language, languageSource } },
                (event) => {
                  if (event.type === "final-text") fixedMessage = event.message;
                },
              ),
            };
          });
          const wireMessage = chatResponse.message ?? fixedMessage;
          const message =
            wireMessage === undefined ? undefined : await messageFromWire(wireMessage);
          return message === undefined ? chatResponse.text : phrasebook.say(message);
        });
      } catch (err) {
        log.error("command_failed", err, { command: opts.command, chatId: opts.chatId });
        if (!(await host.authorization.isAllowedSender({ senderId }))) return;
        const { kind, athleteMessage } = classifyAgentError(err, phrasebook.format);
        await opts.ctx.reply(
          phrasebook.say(kind === "unknown" ? opts.genericReply : athleteMessage),
        );
        return;
      } finally {
        await stopHeartbeat();
      }
      if (response === undefined || !(await host.authorization.isAllowedSender({ senderId }))) {
        log.warn("turn_dropped_sender_not_allowed", undefined, {
          command: opts.command,
          chatId: opts.chatId,
        });
        return;
      }
      writeResend(opts.chatId, response);
      try {
        await sendLongMessage(opts.ctx, response, opts.replyToMessageId);
        await presentWorkoutReview(opts.ctx, opts.chatId, phrasebook);
        const proposal = await host.confirmations.peek({ chatId: opts.chatId, phrasebook });
        if (proposal !== undefined) {
          await opts.ctx.reply(proposal.summary, {
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: phrasebook.say(msg("telegram.confirmation.confirm")),
                    callback_data: `cg:y:${proposal.nonce}`,
                  },
                  {
                    text: phrasebook.say(msg("telegram.confirmation.cancel")),
                    callback_data: `cg:n:${proposal.nonce}`,
                  },
                ],
              ],
            },
          });
        }
      } catch (err) {
        log.error("delivery_failed", err, { command: opts.command, chatId: opts.chatId });
        await opts.ctx.reply(phrasebook.say(DELIVERY_FAILURE_HINT));
      }
    });
  }

  async function presentWorkoutReview(
    ctx: {
      reply: (text: string, options?: Record<string, unknown>) => Promise<unknown>;
      replyWithPhoto: (photo: InputFile, options?: Record<string, unknown>) => Promise<unknown>;
    },
    chatId: string,
    phrasebook: Phrasebook,
    redisplay = false,
  ): Promise<boolean> {
    if (host.workoutApprovals === undefined) return false;
    return deliverWorkoutReview({
      approvals: host.workoutApprovals,
      chatId,
      language: phrasebook.tag,
      redisplay,
      deliver: (text) => sendLongMessage(ctx, text, undefined, "plain"),
      deliverDocument: (document) =>
        deliverTelegramWorkoutReview(ctx, document, (text) =>
          sendLongMessage(ctx, text, undefined, "plain"),
        ),
      controls: async (control) => {
        await ctx.reply(control.prompt, {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text:
                    control.kind === "retry"
                      ? phrasebook.say(msg("workouts.approval.retryRemaining"))
                      : phrasebook.say(msg("telegram.confirmation.confirm")),
                  callback_data: `wc:${control.kind === "retry" ? "retry" : "approve"}:${control.token}`,
                },
                {
                  text: phrasebook.say(msg("telegram.confirmation.cancel")),
                  callback_data: `wc:cancel:${control.token}`,
                },
              ],
            ],
          },
        });
      },
    });
  }

  function flushBufferedChat(chatId: number): void {
    const buf = chatBuffers.get(chatId);
    if (buf === undefined) return;
    chatBuffers.delete(chatId);
    clearTimeout(buf.timer);
    runTurn({
      ctx: {
        reply: buf.reply,
        replyWithPhoto: buf.replyWithPhoto,
        replyWithChatAction: buf.replyWithChatAction,
        from: buf.from,
      },
      phrasebook: buf.phrasebook,
      command: "chat",
      chatId: `telegram:${chatId}`,
      message: buf.fragments.join("\n"),
      athleteText: buf.athleteText,
      genericReply: msg("telegram.error.transport"),
      reservation: buf.reservation,
      senderId: buf.senderId,
      greetingChatId: host.invocations === undefined ? undefined : chatId,
      replyToMessageId: buf.replyToMessageId,
    });
  }

  async function ensureGreeting(
    ctx: {
      chat: { id: number };
      reply: (text: string, options?: Record<string, unknown>) => Promise<unknown>;
    },
    phrasebook: Phrasebook,
  ): Promise<void> {
    if (greeted.has(ctx.chat.id)) return;
    let check = greetingChecks.get(ctx.chat.id);
    if (check === undefined) {
      const chatId = `telegram:${ctx.chat.id}`;
      check = (async () => {
        const { hasSession } = await engine.hasSession({ chatId });
        if (!hasSession) {
          host.usage?.recorder.record({ name: "conversation_started" });
          await ctx.reply(welcomeFor(phrasebook));
        }
        greeted.add(ctx.chat.id);
      })();
      greetingChecks.set(ctx.chat.id, check);
      const cleanup = () => {
        if (greetingChecks.get(ctx.chat.id) === check) greetingChecks.delete(ctx.chat.id);
      };
      void check.then(cleanup, cleanup);
    }
    await check;
  }

  function bufferChatMessage(
    ctx: {
      chat: { id: number };
      from?: { id: number; language_code?: string };
      message: { text: string; message_id?: number };
      reply: (text: string, options?: Record<string, unknown>) => Promise<unknown>;
      replyWithPhoto: (photo: InputFile, options?: Record<string, unknown>) => Promise<unknown>;
      replyWithChatAction: (action: "typing") => Promise<unknown>;
    },
    reservation: TelegramInvocationReservation,
    phrasebook: Phrasebook,
  ): void {
    const text = ctx.message.text;
    const chatId = ctx.chat.id;
    const invocationChatId = `telegram:${chatId}`;
    if (text.startsWith("/")) {
      runTurn({
        ctx,
        phrasebook,
        command: "chat",
        chatId: invocationChatId,
        message: text,
        genericReply: msg("telegram.error.transport"),
        reservation,
        senderId: senderIdOf(ctx),
        greetingChatId: host.invocations === undefined ? undefined : chatId,
        replyToMessageId: ctx.message.message_id,
      });
      return;
    }
    const existing = chatBuffers.get(chatId);
    if (existing !== undefined) clearTimeout(existing.timer);
    const fragments = existing?.fragments ?? [];
    fragments.push(text);
    const timer = setTimeout(() => flushBufferedChat(chatId), CHAT_COALESCE_MS);
    timer.unref?.();
    chatBuffers.set(chatId, {
      fragments,
      phrasebook,
      from: ctx.from,
      senderId: senderIdOf(ctx),
      athleteText: text,
      scope: existing?.scope ?? ledger.currentScope(),
      reservation: existing?.reservation ?? reservation,
      reply: (t, o) => ctx.reply(t, o),
      replyWithPhoto: (photo, options) => ctx.replyWithPhoto(photo, options),
      replyWithChatAction: (a) => ctx.replyWithChatAction(a),
      replyToMessageId: ctx.message.message_id,
      timer,
    });
  }

  bot.use(async (ctx, next) => {
    if (ctx.chat !== undefined && ctx.message?.text?.startsWith("/") === true) {
      flushBufferedChat(ctx.chat.id);
    }
    await next();
  });

  bot.use(dispatchNewUpdates(offsets, host.usage));

  bot.command("language", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const current = await host.language.current();
    await registerChatMenu(ctx.chat.id, phrasebook, current.value === null);
    const message =
      current.origin === "environment"
        ? phrasebook.say(
            msg("telegram.language.environment", {
              variable: "ENDURAGENT_LANGUAGE",
              language: describeLanguage(current.resolved.language).endonym,
            }),
          )
        : phrasebook.say(msg("telegram.language.choose"));
    await ctx.reply(message, {
      reply_markup: languageKeyboard(current, phrasebook),
    });
  });

  bot.command("start", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    greeted.add(ctx.chat.id);
    let memoryFlushed = true;
    const chatId = `telegram:${ctx.chat.id}`;
    const reservation = reserveInvocation(chatId);
    try {
      ({ memoryFlushed } = await reservation.run(() =>
        enqueueEngineStart(chatId, () => ({
          result: engine.resetSession({ chatId }),
        })),
      ));
      resendCache.delete(chatId);
      host.usage?.recorder.record({ name: "conversation_started" });
    } catch (err) {
      log.error("command_failed", err, { command: "start", chatId });
      await ctx.reply(phrasebook.say(msg("telegram.session.resetFailed", { command: "/start" })));
      return;
    }
    const welcomeMessage = welcomeFor(phrasebook);
    await ctx.reply(
      memoryFlushed ? welcomeMessage : `${welcomeMessage}\n\n${phrasebook.say(RESET_CAVEAT_NOTE)}`,
    );
  });

  bot.command("plan", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const chatId = `telegram:${ctx.chat.id}`;
    const reservation = reserveInvocation(chatId);
    await acknowledgeBeforeInvocation(reservation, () =>
      ctx.reply(phrasebook.say(msg("telegram.plan.working"))),
    );
    runTurn({
      ctx,
      phrasebook,
      command: "plan",
      chatId,
      message: "/plan",
      genericReply: msg("telegram.plan.failed"),
      reservation,
      senderId: senderIdOf(ctx),
      replyToMessageId: ctx.message?.message_id,
    });
  });

  bot.command("workout", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const chatId = `telegram:${ctx.chat.id}`;
    const reservation = reserveInvocation(chatId);
    await acknowledgeBeforeInvocation(reservation, () =>
      ctx.reply(phrasebook.say(msg("telegram.workout.working"))),
    );
    runTurn({
      ctx,
      phrasebook,
      command: "workout",
      chatId,
      message: "/workout",
      genericReply: msg("telegram.error.transport"),
      reservation,
      senderId: senderIdOf(ctx),
      replyToMessageId: ctx.message?.message_id,
    });
  });

  bot.command("status", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const chatId = `telegram:${ctx.chat.id}`;
    const reservation = reserveInvocation(chatId);
    await acknowledgeBeforeInvocation(reservation, () =>
      ctx.reply(phrasebook.say(msg("telegram.status.working"))),
    );
    runTurn({
      ctx,
      phrasebook,
      command: "status",
      chatId,
      message: "/status",
      genericReply: msg("telegram.error.transport"),
      reservation,
      senderId: senderIdOf(ctx),
      replyToMessageId: ctx.message?.message_id,
    });
  });

  const operations = host.operations;
  if (operations !== undefined) {
    bot.command("sync", async (ctx) => {
      const phrasebook = await phrasebookForContext(ctx);
      const chatId = `telegram:${ctx.chat.id}`;
      const reservation = reserveInvocation(chatId);
      await acknowledgeBeforeInvocation(reservation, () =>
        ctx.reply(phrasebook.say(msg("telegram.sync.working", { service: "intervals.icu" }))),
      );
      try {
        const result = await reservation.run(() => operations.sync({ chatId, phrasebook }));
        await ctx.reply(result.text);
      } catch (err) {
        log.error("command_failed", err, { command: "sync", chatId });
        await ctx.reply(phrasebook.say(msg("telegram.sync.failed")));
      }
    });
  }

  const diagnostics = host.diagnostics;
  if (diagnostics !== undefined) {
    bot.command("snapshot", async (ctx) => {
      const phrasebook = await phrasebookForContext(ctx);
      const args = (ctx.match ?? "").trim().split(/\s+/).filter(Boolean);
      const sub = args[0]?.toLowerCase() ?? "help";

      if (sub === "help") {
        await ctx.reply(phrasebook.say(SNAPSHOT_HELP));
        return;
      }

      if (sub === "raw") {
        const senderId = ctx.from?.id;
        if (
          typeof senderId !== "number" ||
          !(await host.authorization.isPrimaryOperator({ senderId: String(senderId) }))
        ) {
          await ctx.reply(phrasebook.say(msg("telegram.snapshot.operatorOnly")));
          return;
        }
        const section = args[1];
        const output = await diagnostics.rawSnapshot(
          section === undefined ? { phrasebook } : { section, phrasebook },
        );
        try {
          await sendSnapshotOutput(output, {
            book: phrasebook,
            reply: (text) => sendLongMessage(ctx, text) as Promise<unknown>,
            replyHtml: (html) => ctx.reply(html, { parse_mode: "HTML" }) as Promise<unknown>,
            sendDocument: (buffer, filename, caption) =>
              ctx.replyWithDocument(
                new InputFile(buffer, filename),
                caption === undefined ? undefined : { caption },
              ) as Promise<unknown>,
          });
        } catch (err) {
          log.error("command_failed", err, {
            command: "snapshot",
            chatId: `telegram:${ctx.chat.id}`,
          });
          await ctx.reply(phrasebook.say(msg("telegram.snapshot.failed")));
        }
        return;
      }

      await ctx.reply(phrasebook.say(SNAPSHOT_HELP));
    });
  }

  bot.command("review", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const args = (ctx.match ?? "").trim();
    const chatId = `telegram:${ctx.chat.id}`;
    const reservation = reserveInvocation(chatId);
    await acknowledgeBeforeInvocation(reservation, () =>
      ctx.reply(
        args
          ? phrasebook.say(msg("telegram.review.workingWithArgs", { args }))
          : phrasebook.say(msg("telegram.review.working")),
      ),
    );
    const message = args ? `/review ${args}` : "/review";
    runTurn({
      ctx,
      phrasebook,
      command: "review",
      chatId,
      message,
      genericReply: msg("telegram.review.failed"),
      reservation,
      senderId: senderIdOf(ctx),
      replyToMessageId: ctx.message?.message_id,
    });
  });

  bot.command("feedback", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const prepared = prepareFeedbackText(String(ctx.match ?? ""));
    if (prepared.kind === "usage") {
      await ctx.reply(phrasebook.say(msg("telegram.feedback.usage")));
      return;
    }
    if (prepared.kind === "too-long") {
      await ctx.reply(
        phrasebook.say(
          msg("telegram.feedback.tooLong", { limit: String(ATHLETE_FEEDBACK_MAX_TEXT_CHARS) }),
        ),
      );
      return;
    }
    if (prepared.kind === "invalid") {
      await ctx.reply(phrasebook.say(msg("telegram.feedback.failed")));
      return;
    }
    try {
      const result = await submitFeedback({
        channel: "telegram",
        id: globalThis.crypto.randomUUID(),
        text: prepared.text,
      });
      await ctx.reply(
        phrasebook.say(msg(result.ok ? "telegram.feedback.sent" : "telegram.feedback.failed")),
      );
    } catch (err) {
      log.error("command_failed", err, { command: "feedback", chatId: `telegram:${ctx.chat.id}` });
      await ctx.reply(phrasebook.say(msg("telegram.feedback.failed")));
    }
  });

  bot.command("version", async (ctx) => {
    await phrasebookForContext(ctx);
    await ctx.reply(await host.release.version());
  });

  bot.command("whatsnew", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    await ctx.reply(phrasebook.say(msg("telegram.release.working")));
    try {
      const result = await host.release.whatsNew(phrasebook);
      if (result.kind === "unavailable") {
        await ctx.reply(releaseText(phrasebook, host.release.whatsNewUnavailableText));
        return;
      }
      await sendLongMessage(ctx, result.text);
    } catch (err) {
      log.error("command_failed", err, { command: "whatsnew", chatId: `telegram:${ctx.chat.id}` });
      await ctx.reply(phrasebook.say(msg("telegram.release.failed")));
    }
  });

  bot.command("update", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const release = host.release;
    if (release.updatePolicy !== "npm-self-update") {
      await ctx.reply(releaseText(phrasebook, await release.updateNotice()));
      return;
    }
    const senderId = ctx.from?.id;
    if (
      typeof senderId !== "number" ||
      !(await host.authorization.isPrimaryOperator({ senderId: String(senderId) }))
    ) {
      await ctx.reply(phrasebook.say(msg("telegram.update.operatorOnly")));
      return;
    }

    await ctx.reply(phrasebook.say(msg("telegram.update.checking")));
    let latest: string | undefined;
    try {
      const info = await release.check();
      if (!info) {
        await ctx.reply(phrasebook.say(msg("telegram.update.checkFailed")));
        return;
      }
      if (!info.updateAvailable) {
        await ctx.reply(phrasebook.say(msg("telegram.update.latest", { version: info.current })));
        return;
      }
      latest = info.latest;
      try {
        offsets.recordSelfUpdate({
          updateId: typeof ctx.update?.update_id === "number" ? ctx.update.update_id : null,
          chatId: ctx.chat.id,
          ts: new Date().toISOString(),
          targetVersion: info.latest,
        });
      } catch {
        log.error("self_update_marker_failed", undefined, {
          chatId: `telegram:${ctx.chat.id}`,
        });
        await ctx.reply(phrasebook.say(SELF_UPDATE_MARKER_FAILURE));
        return;
      }
      await ctx.reply(
        phrasebook.say(
          msg("telegram.update.installing", {
            current: info.current,
            latest: info.latest,
            command: release.binaryName,
          }),
        ),
      );
      void stopPolling()
        .then(() => captureDrain().wait())
        .then(() => release.install(info.latest))
        .catch(async () => {
          log.error("self_update_failed", undefined, { chatId: `telegram:${ctx.chat.id}` });
          await ctx.reply(
            phrasebook.say(
              msg("telegram.update.failed", {
                command: `npm install -g ${release.binaryName}@${info.latest} --ignore-scripts`,
              }),
            ),
          );
        })
        .catch(() => {
          log.error("self_update_notice_failed", undefined, { chatId: `telegram:${ctx.chat.id}` });
        })
        .then(() => release.shutdown());
    } catch (err) {
      log.error("command_failed", err, { command: "update", chatId: `telegram:${ctx.chat.id}` });
      await ctx.reply(
        phrasebook.say(
          msg("telegram.update.failed", {
            command: `npm install -g ${release.binaryName}@${latest ?? "latest"} --ignore-scripts`,
          }),
        ),
      );
    }
  });

  bot.on("callback_query:data", async (ctx, next) => {
    const data = ctx.callbackQuery.data;
    if (!data.startsWith("lang:")) {
      await next();
      return;
    }
    const value = parseLanguageCallback(data);
    if (value === undefined) {
      await ctx.answerCallbackQuery();
      return;
    }
    const state = await host.language.set(value);
    const selectedBook = await phrasebookForContext(ctx);
    if (ctx.chat !== undefined)
      await registerChatMenu(ctx.chat.id, selectedBook, state.value === null);
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: languageKeyboard(state, selectedBook) });
    } catch (error) {
      if (
        !(error instanceof GrammyError) ||
        !error.description.includes("message is not modified")
      ) {
        throw error;
      }
    } finally {
      await ctx.answerCallbackQuery(
        state.origin === "environment"
          ? {
              text: selectedBook.say(
                msg("telegram.language.environmentWins", { variable: "ENDURAGENT_LANGUAGE" }),
              ),
            }
          : {},
      );
    }
  });

  bot.on("callback_query:data", async (ctx, next) => {
    if (!ctx.callbackQuery.data.startsWith("wc:")) {
      await next();
      return;
    }
    const approvals = host.workoutApprovals;
    const action = parseWorkoutCallback(ctx.callbackQuery.data);
    if (approvals === undefined || action === null || ctx.chat === undefined) {
      await ctx.answerCallbackQuery();
      return;
    }
    const chatId = `telegram:${ctx.chat.id}`;
    const phrasebook = await phrasebookForContext(ctx);
    const reservation = reserveInvocation(chatId);
    await acknowledgeBeforeInvocation(reservation, () => ctx.answerCallbackQuery());
    dispatch(async () => {
      const outcome = await reservation.run(() =>
        approvals.resolve({
          chatId,
          action,
          language: phrasebook.tag,
        }),
      );
      await removeKeyboard(ctx, chatId);
      await sendLongMessage(ctx, outcome.text, undefined, "plain");
      await presentWorkoutReview(ctx, chatId, phrasebook);
    });
  });

  bot.on("callback_query:data", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const match = /^cg:(y|n):(.+)$/.exec(ctx.callbackQuery.data);
    if (match === null || ctx.chat === undefined) {
      await ctx.answerCallbackQuery();
      return;
    }
    const chatId = `telegram:${ctx.chat.id}`;
    const reservation = reserveInvocation(chatId);
    await acknowledgeBeforeInvocation(reservation, () => ctx.answerCallbackQuery());
    await removeKeyboard(ctx, chatId);
    const choice = match[1];
    const nonce = match[2] ?? "";
    dispatch(async () => {
      const reply = await reservation.run(async () => {
        if (choice === "n") {
          const outcome = await host.confirmations.cancel({ chatId, nonce });
          return outcome === "canceled"
            ? phrasebook.say(msg("telegram.confirmation.canceled"))
            : phrasebook.say(msg("telegram.confirmation.expired"));
        }
        const outcome = await host.confirmations.confirm({ chatId, nonce, phrasebook });
        return phrasebook.say(formatConfirmOutcome(outcome));
      });
      await ctx.reply(reply);
    });
  });

  bot.on("message:text", async (ctx) => {
    const phrasebook = await phrasebookForContext(ctx);
    const chatId = `telegram:${ctx.chat.id}`;
    const text = ctx.message.text;

    if (text.trim().toLowerCase() === RESEND_KEYWORD) {
      const cached = readResend(chatId);
      dispatch(async () => {
        try {
          if (cached !== undefined) await sendLongMessage(ctx, cached);
          const delivered = await presentWorkoutReview(ctx, chatId, phrasebook, true);
          if (cached === undefined && !delivered)
            await ctx.reply(phrasebook.say(msg("telegram.resend.missing")));
        } catch (err) {
          log.error("delivery_failed", err, { command: "resend", chatId });
          await ctx.reply(phrasebook.say(DELIVERY_FAILURE_HINT));
        }
      });
      return;
    }

    const reservation = reserveMessageInvocation(ctx.chat.id);
    if (host.invocations === undefined) await ensureGreeting(ctx, phrasebook);
    void Promise.resolve()
      .then(() => ctx.replyWithChatAction("typing"))
      .catch(() => log.debug("typing_action_failed", { command: "chat", chatId }));
    bufferChatMessage(ctx, reservation, phrasebook);
  });

  bot.catch(async (botError) => {
    log.error("bot_catch", botError.error, {});
    const c = botError.ctx;
    try {
      if (c?.chat) await c.reply((await phrasebookForContext(c)).say(GENERIC_TRANSPORT_APOLOGY));
    } catch (replyErr) {
      log.error("bot_catch_reply_failed", replyErr, {});
    }
  });

  return {
    start: () => {
      prepareStart();
      return ledger.startGeneration(() =>
        input.onStart === undefined ? bot.start() : bot.start({ onStart: input.onStart }),
      );
    },
    stop: stopPolling,
    captureDrain,
    drainPending,
    sendMessage: (chatId, text) => ledger.trackDirectSend(() => bot.api.sendMessage(chatId, text)),
  };
}
