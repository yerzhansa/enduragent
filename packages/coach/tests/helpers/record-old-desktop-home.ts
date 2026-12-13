import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  EMPTY_DROPPED_ACTIVITIES,
  missedWorkoutCardId,
  morningCheckCardId,
  rideDebriefCardId,
  syncProblemCardId,
  weekReviewCardId,
  type CoachDecisionReadModel,
} from "@enduragent/coach-contract";
import { bundledAcceptedCatalog, createConversationStore, type Config } from "@enduragent/core";
import {
  createCoachEngine,
  type EngineHostPorts,
  type ModelTransportRequest,
} from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import {
  LATEST_SCHEMA_VERSION,
  SCHEDULER_SCHEMA_VERSION,
} from "@enduragent/kernel/reference/schemas";
import { createPhysicalRequestLedger, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { inertWriterProtocolListener } from "@enduragent/kernel-node/lock";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { openCoachTimeline } from "../../src/coach-timeline/wiring.js";
import { createLocalCoachComposition, type LocalStoreRuntime } from "../../src/composition.js";
import { activatePlanCreation } from "./plan-creation-v2.js";
import { IDLE_CHAT } from "./idle-chat.js";

const FIXTURE_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../fixtures/old-desktop-home",
);
const CHAT = "desktop";
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const FIRST_DAY_MS = Date.parse("1998-03-02T07:00:00.000Z");
const CONFIG_YAML = [
  "llm:",
  "  provider: anthropic",
  "  model: claude-sonnet-5",
  "session:",
  "  timezone: UTC",
  "",
].join("\n");

const RECORDED_LLM: Config["llm"] = {
  provider: "anthropic",
  model: "claude-sonnet-5",
  apiKey: "recorded-key",
};

export type Reply = (request: ModelTransportRequest) => Promise<string>;

const steady: Reply = async () => "Ninety easy minutes is a good start.";

function installClock(startMs: number): (ms: number) => void {
  const RealDate = Date;
  let offsetMs = startMs - RealDate.now();
  class RecordedDate extends RealDate {
    constructor(...args: unknown[]) {
      super(...((args.length === 0 ? [RealDate.now() + offsetMs] : args) as [number]));
    }
    static override now(): number {
      return RealDate.now() + offsetMs;
    }
  }
  globalThis.Date = RecordedDate as DateConstructor;
  return (ms) => {
    offsetMs += ms;
  };
}

export function homeAt(root: string): AthleteHome {
  return {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
}

function writeFirstFiles(home: AthleteHome): void {
  for (const directory of [home.storeDir, home.archiveDir, home.configDir, join(home.root, "data")])
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(join(home.configDir, "config.yaml"), CONFIG_YAML, { mode: 0o600 });
  const syncedAt = new Date().toISOString();
  writeFileSync(
    join(home.root, "data", "latest.json"),
    JSON.stringify({
      metadata: {
        schema_version: LATEST_SCHEMA_VERSION,
        last_updated: syncedAt,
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
    join(home.root, "data", ".scheduler.json"),
    JSON.stringify({
      schema_version: SCHEDULER_SCHEMA_VERSION,
      last_sync_at: syncedAt,
      next_sync_at: new Date(Date.now() + 60 * MINUTE_MS).toISOString(),
    }),
  );
}

function configOf(home: AthleteHome, intervalsKey = "", llm = RECORDED_LLM): Config {
  return {
    dataSource: "store",
    llm,
    intervals: { apiKey: intervalsKey, athleteId: "synthetic" },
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

function offlineRuntime(
  athleteData: Partial<LocalStoreRuntime["athleteData"]> = {},
): LocalStoreRuntime {
  const ledger = createPhysicalRequestLedger({ storeLimit: 64, legacyLimit: 15, totalLimit: 79 });
  const missing = async () => ({ ok: false, error: "not_found", message: "synthetic" }) as const;
  const empty = async () => ({ ok: true as const, value: [] });
  const runExclusive: LocalStoreRuntime["runExclusive"] = (work) =>
    work(new AbortController().signal);
  const runWindow = async () => ({
    published: true,
    counts: ledger.snapshot(),
    legacySucceeded: true,
    droppedActivities: EMPTY_DROPPED_ACTIVITIES,
  });
  return {
    athleteData: {
      getAthlete: missing,
      listWellness: empty,
      listActivities: empty,
      getActivity: missing,
      getStreams: missing,
      listCalendar: empty,
      freshness: () => undefined,
      ...athleteData,
    },
    currentDroppedActivities: () => EMPTY_DROPPED_ACTIVITIES,
    attemptLedgerForRun: () => ledger,
    runWindow,
    runWindowAfter: async (work) => {
      await work(new AbortController().signal, globalThis.fetch);
      return runWindow();
    },
    runExclusive,
    runOutsideWindow: runExclusive,
    runActivityWrite: async (work) => ({
      value: await runExclusive(work),
      activityReadAvailable: true,
    }),
    abortActiveWindow: () => () => undefined,
    startScheduler: () => undefined,
    close: async () => undefined,
  };
}

function generated(text: string): GenerateResult {
  return {
    text,
    finishReason: "stop",
    toolCalls: [],
    steps: 1,
    usage: {
      inputTokens: 10,
      outputTokens: 10,
      totalTokens: 20,
      inputTokenDetails: { noCacheTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
      outputTokenDetails: { textTokens: 10, reasoningTokens: 0 },
    },
  };
}

export async function openCoach(
  home: AthleteHome,
  reply: Reply,
  options: {
    readonly env?: Record<string, string>;
    readonly now?: () => number;
    readonly backgroundJobs?: boolean;
    readonly intervalsKey?: string;
    readonly llm?: Config["llm"];
    readonly athleteData?: Partial<LocalStoreRuntime["athleteData"]>;
    readonly onPorts?: (ports: EngineHostPorts) => void;
  } = {},
) {
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  await runMigrations(store, MIGRATIONS);
  const catalog = bundledAcceptedCatalog();
  const lifecycle = await createLocalCoachComposition(
    {
      env: { ENDURAGENT_HOME: home.root, ...options.env },
      home,
      context: { home, store, listener: inertWriterProtocolListener },
      config: configOf(home, options.intervalsKey, options.llm),
      catalog,
      readCatalog: () => catalog,
      preferredLanguages: ["en-GB"],
      ...(options.backgroundJobs === true ? { deferInitialRefresh: true } : {}),
    },
    {
      assertRuntimeAthleteOwner: async () => undefined,
      bootstrap: async () => ({
        scheduler: { stop: () => undefined },
        runScheduledOnce: async () => ({ kind: "skipped", reason: "cooldown" }),
      }),
      createRuntime: () => offlineRuntime(options.athleteData),
      createBackend: (backend) => {
        options.onPorts?.(backend.ports);
        return createCoachEngine(backend);
      },
      ...(options.now === undefined ? {} : { now: options.now }),
      modelTransportDecorator: () => ({
        generate: async (request) =>
          generated(
            request.options.caller === "chat" || request.options.caller === "intent-translation"
              ? await reply(request)
              : "Nothing new to save.",
          ),
      }),
    },
  );
  return {
    ...lifecycle,
    async shut() {
      await lifecycle.close();
      await store.close();
    },
  };
}

type Coach = Awaited<ReturnType<typeof openCoach>>;

export function required<T>(operation: T | undefined): T {
  if (operation === undefined) throw new Error("The coach has no such operation.");
  return operation;
}

let submissions = 0;

async function queue(
  coach: Coach,
  text: string,
  attachmentIds: readonly string[] = [],
): Promise<void> {
  await required(coach.engine.enqueueChatMessage)({
    chatId: CHAT,
    submissionId: `recorded-submission-${++submissions}`,
    text,
    ...(attachmentIds.length === 0 ? {} : { attachmentIds: [...attachmentIds] }),
  });
}

export async function addFile(coach: Coach, name: string, text: string): Promise<string> {
  const admitted = await required(coach.operations.admitPastedChatAttachment)({
    chatId: CHAT,
    selectionId: `recorded-selection-${name}`,
    displayName: name,
    dataBase64: Buffer.from(text).toString("base64"),
  });
  if (admitted.status !== "accepted") throw new Error(`Not accepted: ${JSON.stringify(admitted)}`);
  return admitted.attachmentId;
}

async function openTimeline(home: AthleteHome) {
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  const jsonl = createConversationStore(home.root, 0, { platform: process.platform });
  const timeline = await openCoachTimeline({
    chat: IDLE_CHAT,
    root: home.root,
    platform: process.platform,
    store,
    timezone: () => "UTC",
    now: () => Date.now(),
    logger: { debug: () => undefined, warn: () => undefined },
    withChatStore: (work) => work(jsonl),
    planningCleanup: () => async () => undefined,
    attachmentCleanup: async () => undefined,
  });
  await timeline.start();
  return {
    store,
    cards: timeline.cards,
    chat: timeline.route(jsonl),
    async shut() {
      await timeline.stop();
      await store.close();
    },
  };
}

async function askWhichDay(home: AthleteHome): Promise<CoachDecisionReadModel> {
  const timeline = await openTimeline(home);
  const { chat } = timeline;
  const turnId = randomUUID();
  const claimId = randomUUID();
  const athleteText = "Where should the long ride go?";
  const messageId = randomUUID();
  chat.enqueueChatMessage(CHAT, randomUUID(), athleteText, messageId);
  chat.claimChatQueue(CHAT, claimId, turnId, [messageId]);
  const decision = await chat.appendDecisionRequested({
    turnId,
    toolCallId: randomUUID(),
    athleteText,
    requestedAt: new Date().toISOString(),
    decision: {
      decisionId: randomUUID(),
      chatId: CHAT,
      messageId: randomUUID(),
      question: "Which day suits the long ride?",
      options: [
        {
          id: randomUUID(),
          label: "Saturday",
          description: "A rest day follows.",
          recommended: true,
          consequence: "The long ride goes on Saturday.",
        },
        {
          id: randomUUID(),
          label: "Sunday",
          description: "Saturday stays free.",
          recommended: false,
          consequence: "The long ride goes on Sunday.",
        },
      ],
      status: "unanswered",
    },
  });
  chat.completeChatQueueClaim(CHAT, claimId);
  await timeline.shut();
  return decision;
}

async function talk(coach: Coach, advance: (ms: number) => void): Promise<void> {
  const notes = await addFile(coach, "winter-notes.txt", "Two easy weeks, then one long ride.");
  await queue(coach, "Here are my winter notes.", [notes]);
  await required(coach.engine.resumeChatQueue)({ chatId: CHAT });
  advance(20 * MINUTE_MS);
  await queue(coach, "How long should the first long ride be?");
  await required(coach.engine.resumeChatQueue)({ chatId: CHAT });
  advance(20 * MINUTE_MS);
}

async function postEveryCard(
  home: AthleteHome,
  planId: string,
  advance: (ms: number) => void,
): Promise<void> {
  const timeline = await openTimeline(home);
  const { cards, store } = timeline;
  const row = await store.get(
    "SELECT id, name, duration_s FROM plan_workout WHERE plan_id=? AND duration_s > 0 ORDER BY date_key, id LIMIT 1",
    [planId],
  );
  if (row === undefined) throw new Error("The recorded Plan has no workout.");
  const workout = {
    planWorkoutId: String(row.id),
    name: String(row.name),
    durationS: Number(row.duration_s),
  };
  const day = (): string => new Date().toISOString().slice(0, 10);
  const morningCheck = () =>
    cards.post(morningCheckCardId(day()), {
      cardType: "morning-check",
      localDay: day(),
      workout,
      facts: {
        hrv: { ms: 58, changePercent: -4 },
        sleepS: 25_200,
        form: -6,
        restingHeartRateBpm: 49,
      },
      body: "Ride it as planned and keep it easy.",
      actions: ["ride-as-planned", "make-it-easier"],
    });
  const syncProblem = async (): Promise<string> => {
    const cardId = syncProblemCardId(Date.now());
    await cards.post(cardId, {
      cardType: "sync-problem",
      cause: "not-syncing",
      lastGoodSyncAt: new Date(Date.now() - DAY_MS).toISOString(),
    });
    return cardId;
  };
  const activityId = "a".repeat(64);
  await cards.post(rideDebriefCardId(activityId), {
    cardType: "ride-debrief",
    activityId,
    title: { name: "Made-up loop", durationS: 5_400, distanceM: 41_000 },
    facts: { load: 62, intensity: 0.71, averagePowerW: 178, averageHeartRateBpm: 138 },
    body: "A steady ride with an even second half.",
    actions: ["open-activity-review"],
  });
  advance(MINUTE_MS);
  await cards.resolve(await syncProblem(), { answer: "synced-again" });
  advance(MINUTE_MS);
  await morningCheck();
  await cards.answer({ answer: "ride-as-planned", localDay: day() });
  const firstDay = day();
  advance(DAY_MS);
  await cards.post(weekReviewCardId(planId, 1), {
    cardType: "week-review",
    planId,
    week: 1,
    startDay: "1998-03-02",
    endDay: "1998-03-08",
    facts: {
      workouts: { done: 3, counted: 4 },
      time: { doneS: 14_400, plannedS: 18_000 },
      load: 210,
      form: { first: 2, last: -6 },
    },
    nextWeek: {
      startDay: "1998-03-09",
      workouts: [{ localDay: "1998-03-14", name: workout.name, durationS: workout.durationS }],
    },
    body: "A solid week. The next long ride matters most.",
    actions: ["open-calendar", "ask-about-next-week"],
  });
  advance(MINUTE_MS);
  await cards.post(missedWorkoutCardId(firstDay), {
    cardType: "missed-workout",
    localDay: firstDay,
    workouts: [workout],
    week: { done: 2, counted: 3 },
    next: { localDay: "1998-03-14", name: workout.name, durationS: workout.durationS },
    actions: ["move-it", "drop-it", "swap-it"],
  });
  advance(MINUTE_MS);
  await syncProblem();
  advance(MINUTE_MS);
  await morningCheck();
  await timeline.shut();
}

async function makePlan(coach: Coach): Promise<string> {
  let commands = 0;
  const { planId } = await activatePlanCreation(
    coach.operations,
    {
      goal: { kind: "focus", focus: "general", weeks: 4 },
      week: {
        mode: "fixed",
        usableWeekdays: [1, 2, 3, 4, 5, 6, 7],
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        baseline: "regular",
        source: { kind: "athlete" },
      },
      limits: { rules: [] },
      overrides: { start: "1998-03-02", ftp: { kind: "by-feel" } },
    },
    () => `recorded-creation-${++commands}`,
  );
  return planId;
}

async function recordPlanCheck(home: AthleteHome, advance: (ms: number) => void): Promise<void> {
  const understood = {
    outcome: "understood",
    title: "Did I read this right?",
    body: "No ride is longer than half an hour.",
    value: { kind: "longest-workout", minutes: 30 },
  };
  const coach = await openCoach(home, async (request) =>
    request.options.caller === "chat" ? steady(request) : JSON.stringify(understood),
  );
  await talk(coach, advance);
  const planId = await makePlan(coach);
  const active = (await required(coach.operations["plan.list"])({})).active;
  const checked = await coach.operations["plan_change.preview"]({
    commandId: "recorded-plan-check",
    planId,
    expectedVersion: active?.version ?? 0,
    request: { kind: "text", text: "Please keep every ride under half an hour." },
  });
  if (checked.status !== "checked" || checked.pendingCheck?.state !== "ready")
    throw new Error(`The check was not saved: ${JSON.stringify(checked)}`);
  await coach.shut();
}

async function recordWaiting(home: AthleteHome, advance: (ms: number) => void): Promise<void> {
  const first = await openCoach(home, steady);
  await talk(first, advance);
  const planId = await makePlan(first);
  await first.shut();
  advance(60 * MINUTE_MS);
  await postEveryCard(home, planId, advance);
  advance(60 * MINUTE_MS);
  await askWhichDay(home);
  advance(10 * MINUTE_MS);

  const second = await openCoach(home, steady);
  const active = (await required(second.operations["plan.list"])({})).active;
  if (active === null) throw new Error("The recorded Plan is not active.");
  const preview = await second.operations["plan_change.preview"]({
    commandId: "recorded-plan-change",
    planId,
    expectedVersion: active.version,
    intent: { kind: "longest-workout", minutes: 30 },
  });
  if (preview.status !== "previewed")
    throw new Error(`The Plan Change was not made: ${JSON.stringify(preview)}`);
  const route = await addFile(second, "route-ideas.txt", "Flat loop by the river.");
  await queue(second, "Here are two route ideas.", [route]);
  await queue(second, "/status");
  await queue(second, "I can also ride on Friday.");
  await addFile(second, "unsent-file.txt", "A file that was never sent.");
  await required(second.operations.saveChatAttachmentDraftText)({
    chatId: CHAT,
    text: "An unsent draft",
  });
  await second.shut();
}

async function copyWhileReplying(
  home: AthleteHome,
  destination: string,
  start: (coach: Coach) => Promise<unknown>,
  whileRunning: (coach: Coach) => Promise<void> = async () => undefined,
): Promise<void> {
  let started!: () => void;
  let finish!: () => void;
  const running = new Promise<void>((done) => {
    started = done;
  });
  const copied = new Promise<void>((done) => {
    finish = done;
  });
  const coach = await openCoach(home, async (request) => {
    started();
    await copied;
    return steady(request);
  });
  const replying = start(coach);
  await Promise.race([running, replying]);
  await whileRunning(coach);
  copyHome(home.root, destination);
  finish();
  await replying;
  await coach.shut();
  await foldWriteAheadLog(destination);
}

async function foldWriteAheadLog(root: string): Promise<void> {
  const store = openSqliteStorage(join(root, "store", "store.db"));
  await store.get("SELECT count(*) AS entries FROM coach_timeline_entry");
  await store.close();
}

function copyHome(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

async function record(out: string, only?: string): Promise<void> {
  const advance = installClock(FIRST_DAY_MS);
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "record-old-desktop-home-")));
  const freshHome = (name: string): AthleteHome => {
    const home = homeAt(join(scratch, name));
    writeFirstFiles(home);
    return home;
  };
  try {
    const planCheck = freshHome("plan-check");
    await recordPlanCheck(planCheck, advance);
    copyHome(planCheck.root, join(out, "plan-check"));
    if (only === "plan-check") return;

    const waiting = freshHome("waiting");
    await recordWaiting(waiting, advance);
    copyHome(waiting.root, join(out, "waiting"));

    const replyRunning = freshHome("reply-running");
    const before = await openCoach(replyRunning, steady);
    await talk(before, advance);
    await queue(before, "Can I ride twice on Saturday?");
    await before.shut();
    await copyWhileReplying(
      replyRunning,
      join(out, "reply-running"),
      (coach) => required(coach.engine.resumeChatQueue)({ chatId: CHAT }),
      (coach) => queue(coach, "And what about Sunday?"),
    );

    const optionSaved = freshHome("option-saved");
    const talking = await openCoach(optionSaved, steady);
    await talk(talking, advance);
    await talking.shut();
    const question = await askWhichDay(optionSaved);
    const option = question.options[0];
    if (option === undefined) throw new Error("The question has no option.");
    advance(10 * MINUTE_MS);
    await copyWhileReplying(optionSaved, join(out, "option-saved"), (coach) =>
      coach.engine.answerCoachDecision({
        chatId: CHAT,
        decisionId: question.decisionId,
        answer: { kind: "option", optionId: option.id },
      }),
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await record(resolve(process.argv[2] ?? FIXTURE_DIR), process.argv[3]);
}
