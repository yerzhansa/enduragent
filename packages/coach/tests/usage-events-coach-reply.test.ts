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
import { holdsNoStoreLane } from "../src/store-runtime.js";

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
  const root = await mkdtemp(join(await realpath(tmpdir()), "usage-events-coach-reply-"));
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
      await work(new AbortController().signal, globalThis.fetch, holdsNoStoreLane);
      return runWindow();
    },
    runExclusive,
    runOutsideWindow: (work) => runExclusive((signal) => work(signal, holdsNoStoreLane)),
    async runActivityWrite(work) {
      return {
        value: await runExclusive((signal) => work(signal, holdsNoStoreLane)),
        activityReadAvailable: true,
      };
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

function anthropicConfig(home: AthleteHome): Config {
  return {
    dataSource: "store",
    llm: { provider: "anthropic", model: "claude-sonnet-5", apiKey: "synthetic-anthropic-key" },
    intervals: { apiKey: "", athleteId: "synthetic" },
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

async function compose(home: AthleteHome, extra: LocalCoachCompositionDependencies) {
  const catalog = readAcceptedInstallationCatalog(home.root) ?? bundledAcceptedCatalog();
  return createLocalCoachComposition(
    {
      env: { ENDURAGENT_HOME: home.root },
      home,
      context: fakeContext(home),
      config: anthropicConfig(home),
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

function generation(text: string) {
  return {
    text,
    toolCalls: [],
    finishReason: "stop" as const,
    usage: {
      inputTokens: 10,
      outputTokens: 10,
      totalTokens: 20,
      inputTokenDetails: { noCacheTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
      outputTokenDetails: { textTokens: 10, reasoningTokens: 0 },
    },
    steps: 1,
  };
}

let generated = 0;

const replies: ModelTransportDecorator = () => ({
  generate: async () => {
    generated += 1;
    return generation("A short synthetic coaching reply.");
  },
});

beforeEach(() => {
  generated = 0;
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

describe("coach reply usage events", () => {
  it("credits each finished reply to the surface whose call ran the turn", async () => {
    const home = await freshHome();
    const lifecycle = await compose(home, { modelTransportDecorator: replies });
    const desktop: UsageEvent[] = [];
    const telegram: UsageEvent[] = [];
    const chat = lifecycle.desktopChat?.({
      invocations: createInvocationCoordinator(),
      recorded: (target) =>
        withUsageTurnRecorder(target, { record: (event) => desktop.push(event) }),
    });
    const fromTelegram = withUsageTurnRecorder(lifecycle.engine, {
      record: (event) => telegram.push(event),
    });
    try {
      expect(
        await chat?.act({
          chatId: "desktop",
          actionId: "send-1",
          action: {
            kind: "send",
            submissionId: "synthetic-submission",
            text: "Synthetic queued question.",
            attachmentIds: [],
            seenQuestionId: null,
          },
        }),
      ).toEqual({ status: "accepted" });
      await vi.waitFor(() => expect(desktop).toHaveLength(2));
      expect(desktop.map((event) => event.name)).toEqual(["coach_reply_finished", "message_sent"]);
      expect(desktop[0]?.properties).toMatchObject({ provider: "anthropic", outcome: "completed" });

      await fromTelegram.chat({ chatId: "desktop", message: "Synthetic bot question." });
      expect(telegram.map((event) => event.name)).toEqual(["coach_reply_finished"]);
      expect(desktop).toHaveLength(2);

      const generatedBefore = generated;
      await lifecycle.engine.chat({ chatId: "desktop", message: "Synthetic plain question." });
      expect(generated).toBeGreaterThan(generatedBefore);
      expect(desktop.length + telegram.length).toBe(3);
      expect(JSON.stringify([...desktop, ...telegram])).not.toMatch(/synthetic/iu);
    } finally {
      chat?.close();
      await lifecycle.close();
    }
  }, 30_000);
});
