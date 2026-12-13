import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DROPPED_ACTIVITIES, type UsageEvent } from "@enduragent/coach-contract";
import {
  bundledAcceptedCatalog,
  readAcceptedInstallationCatalog,
  withUsageTurnRecorder,
  type Config,
} from "@enduragent/core";
import type { ModelTransportDecorator } from "@enduragent/engine";
import {
  LATEST_SCHEMA_VERSION,
  SCHEDULER_SCHEMA_VERSION,
} from "@enduragent/kernel/reference/schemas";
import { createPhysicalRequestLedger } from "@enduragent/kernel/store";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { inertWriterProtocolListener } from "@enduragent/kernel-node/lock";
import {
  createLocalCoachComposition,
  type LocalCoachCompositionDependencies,
  type LocalStoreRuntime,
} from "../src/composition.js";
import type { CoachStoreWriterContext } from "../src/runtime.js";
import { createInvocationCoordinator } from "../src/daemon/invocation-coordinator.js";
import { firstState } from "./helpers/old-desktop-homes.js";

const ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "DEEPSEEK_API_KEY",
  "ALIBABA_API_KEY",
  "MINIMAX_API_KEY",
  "MOONSHOT_API_KEY",
  "ZAI_API_KEY",
  "OPENROUTER_API_KEY",
  "LLM_API_KEY",
  "LLM_PROVIDER",
  "LLM_MODEL",
  "LLM_FLUSH_MODEL",
  "LLM_COMPACT_MODEL",
  "LLM_BASE_URL",
  "CONTEXT_WINDOW_TOKENS",
  "INTERVALS_API_KEY",
  "INTERVALS_ATHLETE_ID",
  "TELEGRAM_BOT_TOKEN",
  "HISTORY_TOKEN_BUDGET_RATIO",
  "SESSION_IDLE_MINUTES",
  "SESSION_DAILY_RESET_HOUR",
  "SESSION_RESET_ARCHIVE_RETENTION_DAYS",
  "COACH_TZ",
  "ENDURAGENT_CLAUDE_CLI_DISABLED",
  "CLAUDE_CLI_PATH",
  "CODEX_CLI_PATH",
] as const;

const roots: string[] = [];

async function freshHome(): Promise<AthleteHome> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "enqueue-without-credential-"));
  roots.push(root);
  const home = {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(home.configDir, { recursive: true });
  await writeFile(
    join(root, "data", "latest.json"),
    JSON.stringify({
      metadata: {
        schema_version: LATEST_SCHEMA_VERSION,
        last_updated: "1998-07-18T00:00:00.000Z",
        freshness: "fresh",
      },
      athlete_profile: { name: "Synthetic Athlete" },
      current_status: { summary: "current" },
      derived_metrics: { eftp: 260 },
      recent_activities: [],
      planned_workouts: [],
      wellness_data: {},
    }),
  );
  await writeFile(
    join(root, "data", ".scheduler.json"),
    JSON.stringify({
      schema_version: SCHEDULER_SCHEMA_VERSION,
      last_sync_at: "1998-07-18T00:00:00.000Z",
      next_sync_at: "1998-07-18T01:00:00.000Z",
    }),
  );
  return home;
}

function storeRuntime(): LocalStoreRuntime {
  const ledger = createPhysicalRequestLedger({ storeLimit: 64, legacyLimit: 15, totalLimit: 79 });
  let admission = Promise.resolve();
  const runExclusive: LocalStoreRuntime["runExclusive"] = (work) => {
    const run = () => work(new AbortController().signal);
    const task = admission.then(run, run);
    admission = Promise.allSettled([task]).then(() => undefined);
    return task;
  };
  const runWindow = async () => ({
    published: true,
    counts: ledger.snapshot(),
    legacySucceeded: true,
    droppedActivities: EMPTY_DROPPED_ACTIVITIES,
  });
  return {
    athleteData: {
      async getAthlete() {
        return { ok: false, error: "not_found", message: "synthetic" };
      },
      async listWellness() {
        return { ok: true, value: [] };
      },
      async listActivities() {
        return { ok: true, value: [] };
      },
      async getActivity() {
        return { ok: false, error: "not_found", message: "synthetic" };
      },
      async getStreams() {
        return { ok: false, error: "not_found", message: "synthetic" };
      },
      async listCalendar() {
        return { ok: true, value: [] };
      },
      freshness() {
        return undefined;
      },
    },
    currentDroppedActivities: () => EMPTY_DROPPED_ACTIVITIES,
    attemptLedgerForRun: () => ledger,
    runWindow,
    async runWindowAfter(work) {
      await work(new AbortController().signal, globalThis.fetch);
      return runWindow();
    },
    runExclusive,
    runOutsideWindow: runExclusive,
    async runActivityWrite(work) {
      return { value: await runExclusive(work), activityReadAvailable: true };
    },
    abortActiveWindow: () => () => {},
    startScheduler() {},
    async close() {},
  } as LocalStoreRuntime;
}

function fakeContext(home: AthleteHome): CoachStoreWriterContext {
  return {
    home,
    listener: inertWriterProtocolListener,
    store: {
      async exec() {},
      async run() {},
      async get() {
        return undefined;
      },
      async all() {
        return [];
      },
      async close() {},
      async getUserVersion() {
        return 0;
      },
      async setUserVersion() {},
      async transaction<T>(operation: () => Promise<T>) {
        return operation();
      },
    },
  } as CoachStoreWriterContext;
}

function keylessConfig(home: AthleteHome): Config {
  return {
    dataSource: "store",
    llm: { provider: "anthropic", model: "claude-sonnet-5", apiKey: "" },
    intervals: { apiKey: "", athleteId: "synthetic" },
    telegram: { botToken: "" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 200_000,
    dataDir: home.root,
  };
}

async function compose(home: AthleteHome, extra: LocalCoachCompositionDependencies = {}) {
  const catalog = readAcceptedInstallationCatalog(home.root) ?? bundledAcceptedCatalog();
  return createLocalCoachComposition(
    {
      env: { ENDURAGENT_HOME: home.root },
      home,
      context: fakeContext(home),
      config: keylessConfig(home),
      catalog,
      readCatalog: () => readAcceptedInstallationCatalog(home.root) ?? catalog,
    },
    {
      assertRuntimeAthleteOwner: async () => {},
      bootstrap: async () => ({
        scheduler: { stop() {} },
        async runScheduledOnce() {
          return { kind: "skipped", reason: "cooldown" } as never;
        },
      }),
      createRuntime: () => storeRuntime(),
      createRepository: () => ({
        insertIfAbsent: async () => false,
        readCurrent: async () => undefined,
      }),
      createResolver: () => ({
        resolve: async () => ({ kind: "missing", refusal: "missing-cycling-ftp-anchor" }),
      }),
      ...extra,
    },
  );
}

beforeEach(() => {
  for (const key of ENV_KEYS) vi.stubEnv(key, undefined);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    throw new Error(`network disabled: ${String(input instanceof Request ? input.url : input)}`);
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Coach with no AI credential saved", () => {
  it("answers every read Coach makes at launch", async () => {
    const home = await freshHome();
    const lifecycle = await compose(home);
    try {
      const { engine, operations } = lifecycle;
      await expect(engine.getChatQueue?.({ chatId: "desktop" })).resolves.toMatchObject({
        items: [],
      });
      await expect(engine.getCoachDecision({ chatId: "desktop" })).resolves.toEqual({
        decision: null,
      });
      await expect(engine.hasSession({ chatId: "desktop" })).resolves.toEqual({
        hasSession: false,
      });
      await expect(
        operations.getTimelinePage?.({ anchor: { kind: "latest" }, limit: 20 }),
      ).resolves.toMatchObject({ status: "page" });
      await expect(operations.getConversationMigration?.({})).resolves.toBeDefined();
      await expect(operations.listPlanningRequests?.({ chatId: "desktop" })).resolves.toBeDefined();
      await expect(
        operations.getChatAttachmentComposer?.({ chatId: "desktop" }),
      ).resolves.toBeDefined();
    } finally {
      await lifecycle.close();
    }
  }, 30_000);

  it("NoMessageLost: keeps a typed message waiting in the daemon queue under a no-ai hold", async () => {
    const home = await freshHome();
    const lifecycle = await compose(home);
    try {
      const enqueue = lifecycle.engine.enqueueChatMessage;
      expect(enqueue).toBeDefined();
      const snapshot = await enqueue?.({
        chatId: "desktop",
        submissionId: "synthetic-submission",
        text: "Synthetic question before any AI.",
      });
      expect(snapshot?.items.map((item) => item.text)).toEqual([
        "Synthetic question before any AI.",
      ]);
      expect(snapshot?.hold).toEqual({ kind: "no-ai" });
      const reread = await lifecycle.engine.getChatQueue?.({ chatId: "desktop" });
      expect(reread?.items.map((item) => item.text)).toEqual(["Synthetic question before any AI."]);
      const again = await enqueue?.({
        chatId: "desktop",
        submissionId: "synthetic-submission",
        text: "Synthetic question before any AI.",
      });
      expect(again?.items).toHaveLength(1);
    } finally {
      await lifecycle.close();
    }
  }, 30_000);

  it("WaitingMessageNeverStuck, MessageSentOnlyWhenSent: sends the waiting message once after an AI is saved", async () => {
    const home = await freshHome();
    let generated = 0;
    const replies: ModelTransportDecorator = () => ({
      generate: async () => {
        generated += 1;
        const usage = {
          inputTokens: 1,
          outputTokens: 1,
          totalTokens: 2,
          inputTokenDetails: { noCacheTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          outputTokenDetails: { textTokens: 1, reasoningTokens: 0 },
        };
        return {
          text: "Synthetic reply.",
          toolCalls: [],
          finishReason: "stop" as const,
          usage,
          totalUsage: usage,
          steps: 1,
        };
      },
    });
    const lifecycle = await compose(home, { modelTransportDecorator: replies });
    const recorded: UsageEvent[] = [];
    const chat = lifecycle.desktopChat?.({
      invocations: createInvocationCoordinator(),
      recorded: (target) =>
        withUsageTurnRecorder(target, { record: (event) => recorded.push(event) }),
    });
    const sent = () => recorded.filter((event) => event.name === "message_sent");
    try {
      expect(
        await chat?.act({
          chatId: "desktop",
          actionId: "send-1",
          action: {
            kind: "send",
            submissionId: "synthetic-submission",
            text: "Synthetic question before any AI.",
            attachmentIds: [],
            seenQuestionId: null,
          },
        }),
      ).toEqual({ status: "accepted" });
      expect(await firstState(chat)).toMatchObject({
        sending: { kind: "no-ai" },
        waiting: [{ kind: "message", text: "Synthetic question before any AI." }],
      });
      expect(generated).toBe(0);
      expect(recorded).toEqual([]);

      await expect(
        lifecycle.operations.configureRuntime({ llm: { api_key: "synthetic-anthropic-key" } }),
      ).resolves.toMatchObject({ status: "applied" });
      await vi.waitFor(() => expect(sent()).toHaveLength(1));
      expect(generated).toBe(1);
      expect((await firstState(chat)).waiting).toEqual([]);

      await lifecycle.operations.configureRuntime({ llm: { api_key: "synthetic-anthropic-key" } });
      await new Promise((settle) => setTimeout(settle, 200));
      expect(generated).toBe(1);
      expect(sent()).toHaveLength(1);
    } finally {
      chat?.close();
      await lifecycle.close();
    }
  }, 30_000);
});
