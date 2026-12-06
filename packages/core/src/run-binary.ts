import { messageFromWire } from "@enduragent/i18n/messages";
import { AsyncLocalStorage } from "node:async_hooks";
import { msg, type CoachLanguage, type Message } from "@enduragent/i18n";
import { say, cliPhrasebook, withCliPhrasebook } from "./cli-copy.js";
import { createNpmCoachLanguage } from "./language-preference.js";
import { serializeError } from "./logging/serialize-error.js";
import { parseArgs } from "node:util";
import { createInterface as createReadlineInterface } from "node:readline";
import { writeSync } from "node:fs";
import { join } from "node:path";
import type { Sport } from "./sport.js";
import { type BinaryConfig, binaryEnvVar } from "./binary.js";
import type { Memory } from "./memory/store.js";
import { configuredDataDir, envInt, type Config } from "./config.js";
import { isKeylessProvider } from "./runtime-config.js";
import type { AthleteDataReader, PlatformCalendarMutations } from "./athlete-data.js";
import type { ReferenceRuntime } from "./reference/runtime.js";
import { appendUsageLine } from "./usage-ledger.js";
import {
  addSender,
  removeSender,
  listSenders,
  loadAllowedSenders,
  ensureDataDirSecure,
} from "./channels/allowed-senders.js";
import { classifyAgentError } from "./agent/error-classify.js";
import { openModelCatalog } from "./model-catalog-owner.js";
import { warnOrphanSections } from "./memory/orphan-sections.js";
import { getEffectiveSections } from "./sport.js";
import { formatConfirmOutcome, type ConfirmationGate } from "./agent/confirmation-gate.js";
import { makeChatClient } from "./reference/sync/intervals-client-factory.js";
import { openWorkoutChangeSets } from "./workout-change-sets/service.js";
import { openWorkoutChangeSetsWhenReachable } from "./workout-change-sets/reachable.js";
import { createSubsystemLogger } from "./logging/subsystem.js";
import { createTerminalWorkoutApproval } from "./channels/workout-approval.js";
import { resolveUserTimezone } from "@enduragent/engine/sport";
import { cliUsagePrivacyLine } from "./usage-events/notices.js";
import {
  createBinaryUsageEvents,
  dailyVersionCheckOffBy,
  isOfficialBinaryBuild,
  recordSelfHostedPairing,
} from "./usage-events/binary.js";

export function formatCliReply(err: unknown): string {
  return say(classifyAgentError(err, cliPhrasebook().format).athleteMessage);
}

export interface PreparedCoachComposition {
  athleteData?: AthleteDataReader;
  calendarMutations?: PlatformCalendarMutations;
  reference?: ReferenceRuntime;
  close?: () => Promise<void>;
}

export interface RunBinaryHooks {
  readonly workoutChangeSets?: "aggregate-v1";
  prepare?: (input: { config: Config; sport: Sport }) => Promise<PreparedCoachComposition>;
  onStartup?: (memory: Memory) => void | Promise<void>;
}

function usage(binary: BinaryConfig): string {
  const commands = say("cli.startup.usageCommandCommandsSetupInteractiveWizard", {
    binaryName: binary.binaryName,
    telegram: "Telegram",
    setup: "setup",
    version: "version",
    addSender: "add-sender <userId>",
    removeSender: "remove-sender <userId>",
    listSenders: "list-senders",
    help: "--help",
  });
  return `${commands}\n\n${say(cliUsagePrivacyLine())}`;
}

function parseCommand(binary: BinaryConfig): { command: string | null; positionals: string[] } {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { help: { type: "boolean" } },
    strict: false,
  });
  if (values.help) {
    console.log(usage(binary));
    process.exit(0);
  }
  return { command: positionals[0] ?? null, positionals };
}

interface MakeReadlineConfirmOpts {
  timeoutMs: number;
  createInterface?: (opts: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream }) => {
    question(prompt: string, cb: (answer: string) => void): void;
    on(event: "SIGINT" | "close", cb: () => void): unknown;
    close(): void;
  };
  log?: (line: string) => void;
}

export function _parseConfirmAnswer(input: string): boolean {
  const trimmed = input.trim().toLowerCase();
  return trimmed === "y" || trimmed === "yes";
}

export async function _promptProposalConfirm(
  rl: { question(prompt: string, cb: (answer: string) => void): void },
  agent: { confirmations: Pick<ConfirmationGate, "peek" | "confirm" | "cancel"> },
): Promise<void> {
  const proposal = agent.confirmations.peek("cli", cliPhrasebook());
  if (proposal === undefined) return;
  await new Promise<void>((resolve) => {
    rl.question(
      say("cli.startup.confirmYN", { summary: proposal.summary, answers: "y/N" }),
      AsyncLocalStorage.bind((answer: string) => {
        void (async () => {
          if (!_parseConfirmAnswer(answer)) {
            agent.confirmations.cancel("cli", proposal.nonce);
            console.log(say("cli.startup.canceled"));
            resolve();
            return;
          }
          const outcome = await agent.confirmations.confirm("cli", proposal.nonce, cliPhrasebook());
          console.log(say(formatConfirmOutcome(outcome)));
          resolve();
        })();
      }),
    );
  });
}

export function makeReadlineConfirm(
  opts: MakeReadlineConfirmOpts,
): (info: {
  capturedId: string;
  senderUsername: string | undefined;
  senderFirstName: string | undefined;
  botUsername: string;
  binaryName: string;
}) => Promise<boolean> {
  const log = opts.log ?? ((s: string) => console.log(s));
  const create = opts.createInterface ?? createReadlineInterface;

  return async (info) => {
    log("");
    log("==========================================================");
    log(say("cli.startup.capturedOperatorIdFor", { botUsername: info.botUsername }));
    log("==========================================================");
    log(say("cli.startup.userId", { capturedId: info.capturedId }));
    log(say("cli.startup.telegram", { value1: info.senderUsername ?? "—", telegram: "Telegram" }));
    log(say("cli.startup.displayName", { value1: info.senderFirstName ?? "—" }));
    log("==========================================================");
    log("");

    const rl = create({ input: process.stdin, output: process.stdout });

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        try {
          rl.close();
        } catch (error) {
          console.error(say("cli.startup.errorDetail"), error);
        }
        resolve(value);
      };

      const timer = setTimeout(() => finish(false), opts.timeoutMs);

      rl.on("SIGINT", () => {
        clearTimeout(timer);
        finish(false);
      });
      rl.on("close", () => {
        clearTimeout(timer);
        finish(false);
      });

      rl.question(
        say("cli.startup.saveThisAsThePrimaryOperator", { answers: "y/N" }),
        (answer: string) => {
          clearTimeout(timer);
          finish(_parseConfirmAnswer(answer));
        },
      );
    });
  };
}

async function runStartupCapture(
  botToken: string,
  binary: BinaryConfig,
  dataDir: string,
): Promise<void> {
  const captureTimeoutMs =
    envInt(binaryEnvVar(binary.binaryName, "SETUP_CAPTURE_TIMEOUT_MS")) ?? 60_000;
  const confirmTimeoutMs =
    envInt(binaryEnvVar(binary.binaryName, "CAPTURE_CONFIRM_TIMEOUT_MS")) ?? 300_000;
  console.log(
    say("cli.startup.hasNoAllowedSendersConfigured", { displayName: binary.displayName }) +
      say("cli.startup.sendYourBotThePairingCode", {
        telegram: "Telegram",
        seconds: cliPhrasebook().format.number(Math.round(captureTimeoutMs / 1000), {
          useGrouping: false,
        }),
      }) +
      say("cli.startup.pressCtrlCToSkipYou", {
        binaryName: binary.binaryName,
        addSenderCommand: `${binary.binaryName} add-sender <id>`,
        interruptKey: "Ctrl+C",
      }),
  );
  const { captureAndPersistOperator, skipCaptureOnInterrupt } =
    await import("./channels/operator-capture.js");
  const interrupt = skipCaptureOnInterrupt();
  let result: Awaited<ReturnType<typeof captureAndPersistOperator>>;
  try {
    result = await captureAndPersistOperator({
      botToken,
      binary,
      dataDir,
      phrasebook: cliPhrasebook(),
      timeoutMs: captureTimeoutMs,
      signal: interrupt.signal,
      confirm: makeReadlineConfirm({ timeoutMs: confirmTimeoutMs }),
    });
  } finally {
    interrupt.release();
  }
  if (result.status === "captured") {
    console.log(
      say("cli.startup.operatorRegisteredIdStartingBot", { capturedId: String(result.capturedId) }),
    );
  } else {
    console.log(
      say("cli.startup.operatorNotCapturedBotWillStart", {
        status: result.status,
        binaryName: binary.binaryName,
        addSenderCommand: `${binary.binaryName} add-sender <id>`,
      }),
    );
  }
}

async function recordCliPairing(binary: BinaryConfig, dataDir: string): Promise<void> {
  const { getCurrentVersion } = await import("./updater.js");
  await recordSelfHostedPairing({
    binary,
    dataDir,
    appVersion: getCurrentVersion(binary.binaryName),
    env: process.env,
    official: isOfficialBinaryBuild(),
    write: (notice) => console.error(say(notice)),
  });
}

const MUTATORS: Record<"add-sender" | "remove-sender", { fn: (dir: string, id: string) => void }> =
  {
    "add-sender": { fn: addSender },
    "remove-sender": { fn: removeSender },
  };

async function runAllowlistCommand(
  command: "add-sender" | "remove-sender" | "list-senders",
  positionals: string[],
  binary: BinaryConfig,
): Promise<void> {
  const reportError = (err: unknown): never => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(say("cli.startup.error", { msg: msg }));
    return process.exit(1);
  };
  const dataDir = configuredDataDir();

  if (command === "add-sender" || command === "remove-sender") {
    const { fn } = MUTATORS[command];
    const id = positionals[1];
    if (!id) {
      console.error(
        say("cli.startup.usageUserid", { binaryName: binary.binaryName, command: command }),
      );
      process.exit(1);
    }
    let paired = false;
    try {
      paired = command === "add-sender" && !loadAllowedSenders(dataDir).allowFrom.includes(id);
      fn(dataDir, id);
    } catch (err) {
      reportError(err);
    }
    console.log(
      say(
        command === "add-sender"
          ? msg("cli.startup.senderAdded", { id })
          : msg("cli.startup.senderRemoved", { id }),
      ),
    );
    if (paired) await recordCliPairing(binary, dataDir);
    process.exit(0);
  }

  let result: Awaited<ReturnType<typeof listSenders>>;
  try {
    result = await listSenders(dataDir);
  } catch (err) {
    return reportError(err);
  }
  console.log(say("cli.startup.policy", { dmPolicy: result.senders.dmPolicy }));
  console.log(
    say("cli.startup.primaryOperator", { value1: result.senders.primaryOperator ?? "—" }),
  );
  console.log(
    say("cli.startup.allowedSenders", {
      count: result.senders.allowFrom.length,
      formattedCount: cliPhrasebook().format.number(result.senders.allowFrom.length, {
        useGrouping: false,
      }),
    }),
  );
  for (const id of result.senders.allowFrom) {
    const added = result.senders.addedAt[id];
    console.log(
      say("cli.startup.text", {
        id: id,
        value1: added ? say("cli.startup.senderAddedAt", { added }) : "",
      }),
    );
  }
  console.log(
    say("cli.startup.sessionCandidates", {
      count: result.sessionCandidates.length,
      formattedCount: cliPhrasebook().format.number(result.sessionCandidates.length, {
        useGrouping: false,
      }),
    }),
  );
  for (const c of result.sessionCandidates) {
    console.log(
      say("cli.startup.linesLastModified", {
        chatId: c.chatId,
        count: c.lineCount,
        formattedCount: cliPhrasebook().format.number(c.lineCount, { useGrouping: false }),
        lastModified: c.lastModified,
      }),
    );
  }
  process.exit(0);
}

const SHUTDOWN_DRAIN_TIMEOUT_MS = 10_000;

interface BotShutdownDeps {
  stop: () => Promise<void>;
  drainPending?: () => Promise<void>;
  captureDrain?: () => { wait(): Promise<void> };
  dataDir: string;
  markCleanShutdown: (opts: { dataDir: string }) => void;
  exit: (code: number) => void;
  drainTimeoutMs?: number;
  log?: (line: string) => void;
  stopTimer?: () => void | Promise<void>;
  closeReference?: () => void | Promise<void>;
  closePrepared?: () => Promise<void>;
  shutdownCatalog?: () => void | Promise<void>;
}

export function makeBotShutdown(deps: BotShutdownDeps): () => Promise<void> {
  const log = deps.log ?? ((line: string) => writeSync(1, `${line}\n`));
  const drainTimeoutMs = deps.drainTimeoutMs ?? SHUTDOWN_DRAIN_TIMEOUT_MS;
  const reportError = (err: unknown): void =>
    console.error(
      say("cli.startup.shutdownEncounteredAnError", {
        value1: JSON.stringify(serializeError(err)),
      }),
    );
  let shuttingDown = false;
  return AsyncLocalStorage.bind(async function shutdownBot(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    log(say("cli.startup.shuttingDownFinishingInFlightMessages"));
    let stoppedCleanly = false;
    try {
      try {
        await deps.stop();
        const snapshot = deps.captureDrain?.();
        const drain = snapshot === undefined ? deps.drainPending : () => snapshot.wait();
        if (drain === undefined)
          throw new TypeError(
            say("cli.startup.telegramShutdownDrainIsUnavailable", { telegram: "Telegram" }),
          );
        await Promise.race([
          drain(),
          new Promise<void>((resolve) => setTimeout(resolve, drainTimeoutMs).unref?.()),
        ]);
        stoppedCleanly = true;
      } catch (err) {
        reportError(err);
      }
      await deps.stopTimer?.();
      await deps.closeReference?.();
      await deps.closePrepared?.();
      await deps.shutdownCatalog?.();
      if (stoppedCleanly) deps.markCleanShutdown({ dataDir: deps.dataDir });
    } catch (err) {
      reportError(err);
    } finally {
      deps.exit(0);
    }
  });
}

export async function runStartupHook(
  memory: Memory,
  hook?: RunBinaryHooks["onStartup"],
): Promise<void> {
  if (!hook) return;
  try {
    await hook(memory);
  } catch (err) {
    console.warn(
      say("cli.startup.startupHookFailedContinuingWithBinary", {
        value1: JSON.stringify(serializeError(err)),
      }),
    );
  }
}

export async function runBinary(
  sport: Sport,
  binary: BinaryConfig,
  hooks: RunBinaryHooks = {},
): Promise<void> {
  const language = createNpmCoachLanguage(configuredDataDir());
  const phrasebook = await language.phrasebookFor({});
  await withCliPhrasebook(phrasebook, () => runBinaryWithLanguage(sport, binary, hooks, language));
}

async function runBinaryWithLanguage(
  sport: Sport,
  binary: BinaryConfig,
  hooks: RunBinaryHooks,
  coachLanguage: CoachLanguage,
): Promise<void> {
  const { command, positionals } = parseCommand(binary);

  if (command === "setup") {
    const { runSetup } = await import("./setup.js");
    await runSetup(binary);
    process.exit(0);
  }

  if (command === "version") {
    const { getCurrentVersion } = await import("./updater.js");
    console.log(`${binary.binaryName} v${getCurrentVersion(binary.binaryName)}`);
    return;
  }

  if (command === "add-sender" || command === "remove-sender" || command === "list-senders") {
    await runAllowlistCommand(command, positionals, binary);
    return;
  }

  if (command) {
    console.error(say("cli.startup.unknownCommand", { command: command }));
    console.log(usage(binary));
    process.exit(1);
  }

  const { loadConfig, resolveConfigSecrets } = await import("./config.js");
  const { SecretResolutionError } = await import("./secrets/types.js");

  let config;
  try {
    config = await resolveConfigSecrets(loadConfig());
  } catch (err) {
    if (err instanceof SecretResolutionError) {
      console.error(say("cli.startup.configError", { message: err.message }));
      process.exit(1);
    }
    throw err;
  }

  ensureDataDirSecure(config.dataDir);

  const { installCrashHandlers, logBootLine } = await import("./process-guard.js");
  installCrashHandlers({ dataDir: config.dataDir });
  logBootLine({ dataDir: config.dataDir });

  if (!isKeylessProvider(config.llm.provider) && !config.llm.apiKey) {
    console.error(
      say("cli.startup.noLlmApiKeyFoundRun", {
        binaryName: binary.binaryName,
        setupCommand: `${binary.binaryName} setup`,
        apiKeyVariable: "LLM_API_KEY",
        anthropicVariable: "ANTHROPIC_API_KEY",
        openaiVariable: "OPENAI_API_KEY",
        googleVariable: "GOOGLE_GENERATIVE_AI_API_KEY",
        deepseekVariable: "DEEPSEEK_API_KEY",
        alibabaVariable: "ALIBABA_API_KEY",
        minimaxVariable: "MINIMAX_API_KEY",
        moonshotVariable: "MOONSHOT_API_KEY",
        zaiVariable: "ZAI_API_KEY",
        openrouterVariable: "OPENROUTER_API_KEY",
      }),
    );
    process.exit(1);
  }

  if (config.llm.provider === "codex-agent") {
    const { runCodexAgentStartupGate } = await import("./codex-agent-startup.js");
    await runCodexAgentStartupGate({ settings: config.llm.codexAgent, model: config.llm.model });
  }

  const bootStart = Date.now();
  const { getCurrentVersion } = await import("./updater.js");
  const usageEvents = createBinaryUsageEvents({
    binary,
    dataDir: config.dataDir,
    mode: config.telegram.botToken ? "telegram" : "cli",
    appVersion: getCurrentVersion(binary.binaryName),
    env: process.env,
    platform: process.platform,
    official: isOfficialBinaryBuild(),
  });
  const prepared = (await hooks.prepare?.({ config, sport })) ?? {};
  const modelCatalog = openModelCatalog({
    cacheDirectory: join(config.dataDir, "config", "model-catalog", "cli-runtime"),
    installationRoot: config.dataDir,
  });
  await modelCatalog.start();
  const { createCoachEngine } = await import("./agent/coach-engine.js");
  if (
    hooks.workoutChangeSets !== undefined &&
    sport.workoutPreparation?.version !== hooks.workoutChangeSets
  ) {
    throw new TypeError("Workout preparation capability is unavailable for this sport.");
  }
  const workoutApprovals =
    hooks.workoutChangeSets === "aggregate-v1" && config.intervals.apiKey
      ? await openWorkoutChangeSetsWhenReachable(
          () =>
            openWorkoutChangeSets({
              dataDir: config.dataDir,
              client: makeChatClient(config.intervals),
              timezone: resolveUserTimezone(config.session.timezone),
              onDecision: ({ decision, workoutCount }) =>
                usageEvents.client.record({
                  name: "change_set_decided",
                  properties: { decision, workout_count: workoutCount },
                }),
            }),
          (error) =>
            createSubsystemLogger("workout-approvals", config.dataDir).warn(
              "workout_approvals_unavailable_at_start",
              error,
              { reason: error.reason },
            ),
        )
      : undefined;
  const engine = createCoachEngine(sport, config, {
    workoutPreparation: workoutApprovals?.preparation,
    language: coachLanguage,
    athleteData: prepared.athleteData,
    calendarMutations: prepared.calendarMutations,
    catalog: modelCatalog.current(),
    onCoachReplyFinished: (event) => usageEvents.client.record(event),
  });

  await runStartupHook(engine.getMemory(), hooks.onStartup);

  warnOrphanSections(engine.getMemory(), getEffectiveSections(sport));

  const { bootstrapReference } = await import("./reference/runtime.js");
  console.log(
    say("cli.startup.syncingTrainingDataFromIntervalsIcu", { platform: "intervals.icu" }),
  );
  const reference =
    prepared.reference ??
    (await bootstrapReference({
      dataDir: config.dataDir,
      intervals: config.intervals,
      readCalendarTimeZone: () => config.session.timezone,
      sport,
    }));
  let runtimeClosed = false;
  const closeRuntime = AsyncLocalStorage.bind(async (): Promise<void> => {
    if (runtimeClosed) return;
    runtimeClosed = true;
    reference.scheduler.stop();
    try {
      await Promise.race([
        engine.settle(),
        new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_DRAIN_TIMEOUT_MS).unref?.()),
      ]);
    } catch (err) {
      console.error(say("cli.startup.memoryFlushDidNotFinishBefore"), err);
    }
    await workoutApprovals?.close();
    await prepared.close?.();
  });

  appendUsageLine(config.dataDir, {
    ts: Date.now(),
    kind: "boot",
    provider: config.llm.provider,
    model: config.llm.model,
    durationMs: Date.now() - bootStart,
  });

  if (config.telegram.botToken) {
    const allowed = loadAllowedSenders(config.dataDir);
    const needsCapture =
      allowed.dmPolicy === "pairing" &&
      allowed.allowFrom.length === 0 &&
      Boolean(config.telegram.botToken) &&
      process.stdin.isTTY === true;
    if (needsCapture) {
      await runStartupCapture(config.telegram.botToken, binary, config.dataDir);
    }

    const { createTelegramBot } = await import("./channels/telegram.js");
    const { createNpmTelegramHost, notifyNpmTelegramUpdate } =
      await import("./channels/npm-telegram-host.js");
    const { startNpmTelegramPolling } = await import("./channels/npm-telegram-polling.js");
    const telegram = createTelegramBot({
      token: config.telegram.botToken,
      webhookPolicy: "delete-before-polling",
      engine,
      host: {
        ...createNpmTelegramHost({
          language: coachLanguage,
          binary,
          confirmations: engine.confirmations,
          workoutApprovals,
          dataDir: config.dataDir,
          reference: reference.services,
          shutdown: () => shutdownTelegram(),
        }),
        usage: usageEvents.telegram,
      },
      dataDir: config.dataDir,
    });
    usageEvents.announceBot((line) => console.error(say(line)));
    console.log(
      say("cli.startup.telegramModeIsRunningOpenTelegram", {
        displayName: binary.displayName,
        telegram: "Telegram",
        interruptKey: "Ctrl+C",
      }),
    );
    let shuttingDown = false;
    startNpmTelegramPolling({
      start: () => telegram.start(),
      isShutdownLatched: () => shuttingDown,
      reportFatal: async (error) => {
        const { reportFatal } = await import("./process-guard.js");
        reportFatal(error, { dataDir: config.dataDir });
      },
    });

    const { markCleanShutdown } = await import("./process-guard.js");
    const shutdownBot = makeBotShutdown({
      stop: () => telegram.stop(),
      captureDrain: () => telegram.captureDrain(),
      closePrepared: closeRuntime,
      shutdownCatalog: () => modelCatalog.shutdown(),
      dataDir: config.dataDir,
      markCleanShutdown,
      exit: (code) => process.exit(code),
    });
    const shutdownTelegram = (): Promise<void> => {
      shuttingDown = true;
      return shutdownBot();
    };
    const onSignal = function onSignal(): void {
      void shutdownTelegram();
    };
    process.once("SIGTERM", onSignal);
    process.once("SIGINT", onSignal);

    if (dailyVersionCheckOffBy(binary.binaryName, process.env) === undefined) {
      void notifyNpmTelegramUpdate(telegram, config.dataDir, binary, coachLanguage);
      const DAY_MS = 24 * 60 * 60 * 1000;
      setInterval(
        () => void notifyNpmTelegramUpdate(telegram, config.dataDir, binary, coachLanguage),
        DAY_MS,
      ).unref?.();
    }
  } else {
    usageEvents.announceCli((notice) => console.error(say(notice)));
    console.log(say("cli.startup.cliModeTypeYourMessage", { displayName: binary.displayName }));
    const { createInterface } = await import("node:readline");
    const { markCleanShutdown } = await import("./process-guard.js");
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: "> ",
    });
    const terminalWorkoutApproval =
      workoutApprovals === undefined
        ? undefined
        : createTerminalWorkoutApproval({
            approvals: workoutApprovals,
            language: () => cliPhrasebook().tag,
            output: async (text) => {
              console.log(`\n${text}\n`);
            },
          });

    let replClosed = false;
    const promptIfOpen = (): void => {
      if (!replClosed) rl.prompt();
    };
    rl.on("close", () => {
      replClosed = true;
      void closeRuntime()
        .finally(() => modelCatalog.shutdown())
        .then(() => markCleanShutdown({ dataDir: config.dataDir }))
        .finally(() => process.exit(0));
    });

    await terminalWorkoutApproval?.present(true);
    rl.prompt();
    let lineQueue: Promise<void> = Promise.resolve();
    rl.on(
      "line",
      AsyncLocalStorage.bind((line: string) => {
        lineQueue = lineQueue.then(async () => {
          if (replClosed) return;
          const input = line.trim();
          if (!input) {
            rl.prompt();
            return;
          }
          if (input === "/quit" || input === "/exit") {
            rl.close();
            return;
          }

          try {
            if (await terminalWorkoutApproval?.handle(input)) {
              promptIfOpen();
              return;
            }
            const { language, source: languageSource } = await coachLanguage.resolveFor({
              athleteText: input,
            });
            if (replClosed) return;
            let fixedMessage: Promise<Message | undefined> | undefined;
            usageEvents.client.record({ name: "message_sent" });
            const response = await engine.chat(
              {
                chatId: "cli",
                message: input,
                turn: { language, languageSource },
              },
              (event) => {
                if (event.type === "final-text") {
                  fixedMessage =
                    event.message === undefined ? undefined : messageFromWire(event.message);
                }
              },
            );
            const message = await fixedMessage;
            console.log("\n" + (message === undefined ? response.text : say(message)) + "\n");
            if (replClosed) return;
            await _promptProposalConfirm(rl, engine);
            await terminalWorkoutApproval?.present();
          } catch (err) {
            console.error(say("cli.startup.errorDetail"), err);
            console.log("\n" + formatCliReply(err) + "\n");
          }
          promptIfOpen();
        });
        return lineQueue;
      }),
    );
  }
}
