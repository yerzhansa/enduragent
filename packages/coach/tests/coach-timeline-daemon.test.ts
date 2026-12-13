import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DROPPED_ACTIVITIES } from "@enduragent/coach-contract";
import {
  bundledAcceptedCatalog,
  readAcceptedInstallationCatalog,
  type Config,
} from "@enduragent/core";
import type { ModelTransportDecorator } from "@enduragent/engine";
import {
  LATEST_SCHEMA_VERSION,
  SCHEDULER_SCHEMA_VERSION,
} from "@enduragent/kernel/reference/schemas";
import {
  createCoachTimelineRepository,
  createPhysicalRequestLedger,
  runMigrations,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { inertWriterProtocolListener } from "@enduragent/kernel-node/lock";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createLocalCoachComposition, type LocalStoreRuntime } from "../src/composition.js";
import { createInvocationCoordinator } from "../src/daemon/invocation-coordinator.js";
import type { CoachStoreWriterContext } from "../src/runtime.js";
import { copyFixtureHome } from "./helpers/coach-timeline-homes.js";
import { planWorkout, seedActivePlan } from "./helpers/training-seed.js";

const ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "LLM_API_KEY",
  "LLM_PROVIDER",
  "LLM_MODEL",
  "LLM_BASE_URL",
  "INTERVALS_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "COACH_TZ",
  "ENDURAGENT_CLAUDE_CLI_DISABLED",
  "CLAUDE_CLI_PATH",
  "CODEX_CLI_PATH",
] as const;

const cleanups: (() => Promise<void> | void)[] = [];
const MORNING_MS = Date.parse("1998-05-12T09:30:00+02:00");
const REJECT_MIGRATION = `CREATE TRIGGER reject_migration BEFORE INSERT ON coach_timeline_entry
WHEN NEW.source = 'migrated'
BEGIN SELECT RAISE(ABORT, 'Synthetic migration failure'); END`;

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
  const missing = async () => ({ ok: false, error: "not_found", message: "synthetic" });
  const empty = async () => ({ ok: true, value: [] });
  return {
    athleteData: {
      getAthlete: missing,
      listWellness: empty,
      listActivities: empty,
      getActivity: missing,
      getStreams: missing,
      listCalendar: empty,
      freshness: () => undefined,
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

function migratedHome(): AthleteHome {
  const fixture = copyFixtureHome("three-conversations");
  cleanups.push(() => rmSync(fixture.root, { recursive: true, force: true }));
  const root = realpathSync(mkdtempSync(join(tmpdir(), "coach-timeline-daemon-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  cpSync(fixture.home, root, { recursive: true });
  mkdirSync(join(root, "data"), { recursive: true });
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(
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
  writeFileSync(
    join(root, "data", ".scheduler.json"),
    JSON.stringify({
      schema_version: SCHEDULER_SCHEMA_VERSION,
      last_sync_at: "1998-07-18T00:00:00.000Z",
      next_sync_at: "1998-07-18T01:00:00.000Z",
    }),
  );
  return {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
}

function config(home: AthleteHome): Config {
  return {
    dataSource: "store",
    llm: { provider: "anthropic", model: "claude-sonnet-5", apiKey: "synthetic-anthropic-key" },
    intervals: { apiKey: "", athleteId: "synthetic" },
    telegram: { botToken: "" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "Europe/Madrid",
    },
    contextWindowTokens: 200_000,
    dataDir: home.root,
  };
}

function stubProvider() {
  const chatRequests: ModelMessage[][] = [];
  const callers: (string | undefined)[] = [];
  let markEntered!: () => void;
  const entered = new Promise<void>((resolve) => {
    markEntered = resolve;
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = false;
  let searchQuery: string | undefined;
  const searches: string[] = [];
  const decorator: ModelTransportDecorator = () => ({
    generate: async (request) => {
      callers.push(request.options.caller);
      if (request.options.caller === "chat") {
        chatRequests.push([...(request.options.messages ?? [])]);
        const search = request.options.tools?.conversation_search?.execute;
        if (searchQuery !== undefined && search !== undefined) {
          const options = { toolCallId: "search", messages: [] };
          const context = { ...options, experimental_context: request.options.context };
          searches.push(JSON.stringify(await search({ query: searchQuery }, context)));
          searchQuery = undefined;
        }
        if (hold) {
          hold = false;
          markEntered();
          await released;
        }
      }
      return {
        text: "A short synthetic coaching reply.",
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
    },
  });
  return {
    decorator,
    chatRequests,
    callers,
    entered,
    release,
    holdNext: () => {
      hold = true;
    },
    searchNext: (query: string) => {
      searchQuery = query;
    },
    searches,
  };
}

async function migratedStore() {
  const store = openSqliteStorage(":memory:");
  cleanups.push(() => store.close());
  await runMigrations(store, MIGRATIONS);
  return store;
}

async function seedDiscardedWorkoutChange(
  store: Awaited<ReturnType<typeof migratedStore>>,
  changeId: string,
): Promise<void> {
  const planId = (await store.get("SELECT plan_id FROM planning_plan WHERE status = 'active'"))
    ?.plan_id;
  if (typeof planId !== "string") throw new Error("Seed an active Plan first.");
  const workout = (minutes: number) => ({
    id: "w",
    name: "Long ride",
    kind: "endurance",
    date: "1998-05-16",
    minutes,
  });
  await store.run(
    `INSERT INTO plan_revision (id,plan_id,revision_number,parent_revision_number,source_kind,source_id,snapshot_json,fingerprint,created_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,?,1,NULL,'migration',NULL,'{}',?,1,'test-device',1,0)`,
    [`${"0".repeat(25)}R`, planId, "0".repeat(64)],
  );
  await store.run(
    `INSERT INTO plan_change (id,plan_id,status,version,base_revision_number,result_revision_number,diff_json,rationale,premises_json,preview_fingerprint,reconciliation_effect_json,created_at_ms,updated_at_ms,terminal_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,?,'discarded',2,1,NULL,?,'Shorter long ride','[]',?,'{}',1,2,2,'test-device',2,0)`,
    [
      changeId,
      planId,
      JSON.stringify({
        title: "Shorter long ride",
        intent: {},
        diff: [{ workoutId: `${"0".repeat(24)}20`, before: workout(150), after: workout(120) }],
        totals: {
          before: { plan: 150, weeks: [{ number: 1, minutes: 150 }] },
          after: { plan: 120, weeks: [{ number: 1, minutes: 120 }] },
        },
        supersedes: null,
        premises: [],
        confidence: "high",
      }),
      "0".repeat(64),
    ],
  );
}

async function compose(
  home: AthleteHome,
  decorator: ModelTransportDecorator,
  given?: Awaited<ReturnType<typeof migratedStore>>,
  daemon?: { readonly now: () => number },
) {
  const store = given ?? (await migratedStore());
  const catalog = readAcceptedInstallationCatalog(home.root) ?? bundledAcceptedCatalog();
  const lifecycle = await createLocalCoachComposition(
    {
      env: { ENDURAGENT_HOME: home.root },
      home,
      context: { home, listener: inertWriterProtocolListener, store } as CoachStoreWriterContext,
      config: config(home),
      catalog,
      readCatalog: () => readAcceptedInstallationCatalog(home.root) ?? catalog,
      ...(daemon === undefined ? {} : { deferInitialRefresh: true }),
    },
    {
      ...(daemon === undefined ? {} : { now: daemon.now }),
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
      modelTransportDecorator: decorator,
    },
  );
  cleanups.push(() => lifecycle.close());
  const chat = lifecycle.desktopChat?.({
    invocations: createInvocationCoordinator(),
    recorded: (target) => target,
  });
  if (chat === undefined) throw new Error("The desktop Chat did not open.");
  cleanups.push(async () => chat.close());
  return Object.assign(lifecycle, { chat });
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
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("desktop coach timeline in the daemon", () => {
  it("moves a three-conversation home and sends the model only the current conversation", async () => {
    const home = migratedHome();
    const provider = stubProvider();
    const lifecycle = await compose(home, provider.decorator);

    expect(await lifecycle.operations.getConversationMigration!({})).toEqual({
      schemaVersion: 1,
      status: "done",
    });
    await lifecycle.engine.chat({ chatId: "desktop", message: "How did my week go?" });

    const sent = JSON.stringify(provider.chatRequests.at(-1));
    expect(sent).toContain("The athlete slept badly on 11 Mar");
    expect(sent).toContain("Feeling fresher today.");
    expect(sent).toContain("The upload failed halfway.");
    expect(sent).toContain("How did my week go?");
    expect(sent).not.toContain("Morning, slept badly.");
    expect(sent).not.toContain("Back from the training camp.");
    expect(sent).not.toContain("Here are my notes from the weekend rides.");
    const page = await lifecycle.operations.getTimelinePage!({
      anchor: { kind: "latest" },
      limit: 50,
    });
    if (page.status !== "page") throw new Error("expected a page");
    expect(page.items).toHaveLength(21);
    expect(page.items.at(-1)?.entry).toMatchObject({
      kind: "turn",
      coachText: "A short synthetic coaching reply.",
    });
  }, 30_000);

  it("refuses Delete history while a desktop reply runs and deletes once it ends", async () => {
    const home = migratedHome();
    const provider = stubProvider();
    const lifecycle = await compose(home, provider.decorator);
    provider.holdNext();
    expect(
      await lifecycle.chat.act({
        chatId: "desktop",
        actionId: "send-1",
        action: {
          kind: "send",
          submissionId: "submission-1",
          text: "Plan my weekend.",
          attachmentIds: [],
          seenQuestionId: null,
        },
      }),
    ).toEqual({ status: "accepted" });
    await provider.entered;

    expect(await lifecycle.operations.deleteConversationHistory!({ scope: "everything" })).toEqual({
      schemaVersion: 2,
      status: "refused",
      reason: "reply-running",
    });

    provider.release();
    await vi.waitFor(async () => {
      const page = await lifecycle.operations.getTimelinePage!({
        anchor: { kind: "latest" },
        limit: 50,
      });
      if (page.status !== "page" || page.items.length !== 21) throw new Error("reply not saved");
    });
    expect(await lifecycle.operations.deleteConversationHistory!({ scope: "everything" })).toEqual({
      schemaVersion: 1,
      status: "deleted",
      deletedEntries: 23,
    });
    expect(
      await lifecycle.operations.getTimelinePage!({ anchor: { kind: "latest" }, limit: 50 }),
    ).toEqual({
      schemaVersion: 1,
      status: "page",
      items: [],
      reachedStart: true,
      reachedEnd: true,
    });
  }, 30_000);
});

describe("desktop proactive cards and the conversation move", () => {
  it("posts no card while the move has failed, so a later move keeps the coach's context", async () => {
    const home = migratedHome();
    const provider = stubProvider();
    const store = await migratedStore();
    await seedActivePlan(store, [planWorkout(1, 19_980_512)]);
    await store.run(REJECT_MIGRATION);
    const daemon = { now: () => MORNING_MS };
    const failed = await compose(home, provider.decorator, store, daemon);
    expect(await failed.operations.getConversationMigration!({})).toMatchObject({
      status: "failed",
    });
    await failed.close();
    const writerCallsWhileFailed = provider.callers.filter((caller) => caller === "coach-text");

    await store.run("DROP TRIGGER reject_migration");
    const moved = await compose(home, provider.decorator, store, daemon);
    expect(await moved.operations.getConversationMigration!({})).toEqual({
      schemaVersion: 1,
      status: "done",
    });
    await moved.engine.chat({ chatId: "desktop", message: "How did my week go?" });

    const sent = JSON.stringify(provider.chatRequests.at(-1));
    expect(sent).toContain("Feeling fresher today.");
    expect(sent).toContain("The upload failed halfway.");
    expect(writerCallsWhileFailed).toEqual([]);
  }, 30_000);

  it("records no Not now while the move has failed, so a later move keeps the coach's context", async () => {
    const home = migratedHome();
    const provider = stubProvider();
    const store = await migratedStore();
    await seedActivePlan(store, [planWorkout(1, 19_980_512)]);
    const changeId = `${"0".repeat(25)}C`;
    await seedDiscardedWorkoutChange(store, changeId);
    await store.run(REJECT_MIGRATION);
    const daemon = { now: () => MORNING_MS };
    const failed = await compose(home, provider.decorator, store, daemon);
    expect(await failed.operations.getConversationMigration!({})).toMatchObject({
      status: "failed",
    });

    expect(
      await failed.operations.answerCoachCard!({ answer: "not-now", changeId }),
    ).not.toMatchObject({ status: "answered" });
    await failed.close();

    await store.run("DROP TRIGGER reject_migration");
    const moved = await compose(home, provider.decorator, store, daemon);
    expect(await moved.operations.getConversationMigration!({})).toEqual({
      schemaVersion: 1,
      status: "done",
    });
    expect(await moved.operations.answerCoachCard!({ answer: "not-now", changeId })).toMatchObject({
      status: "answered",
    });
    await moved.engine.chat({ chatId: "desktop", message: "How did my week go?" });

    const sent = JSON.stringify(provider.chatRequests.at(-1));
    expect(sent).toContain("Feeling fresher today.");
    expect(sent).toContain("The upload failed halfway.");
    expect(sent).toContain("[Card answered");
  }, 30_000);

  it("starts the cards once Try again moves the conversation, and the coach reads both", async () => {
    const home = migratedHome();
    const provider = stubProvider();
    const store = await migratedStore();
    await seedActivePlan(store, [planWorkout(1, 19_980_512)]);
    await store.run(REJECT_MIGRATION);
    const lifecycle = await compose(home, provider.decorator, store, { now: () => MORNING_MS });
    await store.run("DROP TRIGGER reject_migration");

    expect(await lifecycle.operations.retryConversationMigration!({})).toEqual({
      schemaVersion: 1,
      status: "done",
    });
    await vi.waitFor(async () => {
      const page = await lifecycle.operations.getTimelinePage!({
        anchor: { kind: "latest" },
        limit: 50,
      });
      expect(page.status === "page" ? page.items.at(-1)?.entry.kind : page.status).toBe("card");
    });
    await lifecycle.engine.chat({ chatId: "desktop", message: "How did my week go?" });

    const sent = JSON.stringify(provider.chatRequests.at(-1));
    expect(sent).toContain("Feeling fresher today.");
    expect(sent).toContain("[Card 12 May 09:30]");
  }, 30_000);
});

describe("searching the desktop coach conversation", () => {
  async function searchable() {
    const home = migratedHome();
    const provider = stubProvider();
    const store = await migratedStore();
    const lifecycle = await compose(home, provider.decorator, store);
    await lifecycle.engine.chat({
      chatId: "desktop",
      message: "My left knee aches after the climb.",
    });
    const coachSearch = async (query: string) => {
      provider.searchNext(query);
      await lifecycle.engine.chat({ chatId: "desktop", message: "Remind me." });
      return provider.searches.at(-1) ?? "";
    };
    const athleteSearch = (query: string) =>
      lifecycle.operations.searchTimeline!({ query, limit: 50 });
    return { lifecycle, store, coachSearch, athleteSearch };
  }

  it("finds desktop words for the coach and the athlete, never another chat's", async () => {
    const { lifecycle, coachSearch, athleteSearch } = await searchable();
    await lifecycle.engine.chat({ chatId: "telegram:1", message: "The knee brace arrived." });

    const knee = await coachSearch("knee");
    expect(knee).toContain("My left knee aches after the climb.");
    expect(knee).not.toContain("brace");
    const slept = await coachSearch("slept badly");
    expect(slept).toContain("Morning, slept badly.");
    expect(slept).toMatch(/"day":"1998-03-\d\d"/u);

    const found = await athleteSearch("slept bad");
    if (found.status !== "results") throw new Error("expected results");
    expect(found).toMatchObject({ total: 1, firstIndex: 0 });
    const day = found.matches[0]?.localDay ?? "";
    expect(day).toMatch(/^1998-03-\d\d$/u);
    expect(await lifecycle.operations.listTimelineDays!({ month: "1998-03" })).toMatchObject({
      days: expect.arrayContaining([day]),
      firstDay: expect.stringMatching(/^1998-0[23]-\d\d$/u),
    });
  }, 30_000);

  it("never returns what Delete history erased or has started to erase", async () => {
    const { lifecycle, store, coachSearch, athleteSearch } = await searchable();
    expect(await coachSearch("slept badly")).toContain("Morning, slept badly.");

    expect(
      await lifecycle.operations.deleteConversationHistory!({ scope: "older-than-90-days" }),
    ).toMatchObject({ status: "deleted" });
    expect(await coachSearch("slept badly")).not.toContain("slept");
    expect(await athleteSearch("slept badly")).toMatchObject({ total: 0, matches: [] });
    expect(await coachSearch("knee")).toContain("My left knee aches after the climb.");

    await createCoachTimelineRepository(store).recordErasure({
      beforeMs: Number.MAX_SAFE_INTEGER,
      scope: "everything",
      erasedAtMs: Date.now(),
    });
    expect(await coachSearch("knee")).not.toContain("knee");
    expect(await athleteSearch("knee")).toMatchObject({ total: 0, matches: [] });
  }, 30_000);
});
