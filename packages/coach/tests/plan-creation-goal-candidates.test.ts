import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DROPPED_ACTIVITIES,
  type CoachEngine,
  type PlanCreationAnswerInput,
  type PlanCreationCardModel,
} from "@enduragent/coach-contract";
import { bundledAcceptedCatalog, type Config } from "@enduragent/core";
import {
  LATEST_SCHEMA_VERSION,
  SCHEDULER_SCHEMA_VERSION,
} from "@enduragent/kernel/reference/schemas";
import { createPhysicalRequestLedger, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { inertWriterProtocolListener } from "@enduragent/kernel-node/lock";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  createLocalCoachComposition,
  type LocalCoachComposition,
  type LocalStoreRuntime,
} from "../src/composition.js";
import type { CoachStoreWriterContext } from "../src/runtime.js";

const roots: string[] = [];
const stores: CoachStoreWriterContext["store"][] = [];
const lifecycles: LocalCoachComposition[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const lifecycle of lifecycles.splice(0)) await lifecycle.close().catch(() => undefined);
  for (const store of stores.splice(0)) await store.close().catch(() => undefined);
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const TODAY = Date.UTC(1998, 8, 2, 12);

const syncedEvents = [
  { id: 31, name: "Spring classic", start_date_local: "1998-08-30T09:00:00", category: "RACE_B" },
  {
    id: 32,
    name: "Synthetic Gran Fondo",
    start_date_local: "1998-10-17T07:00:00",
    category: "RACE_A",
  },
  {
    id: 33,
    name: "Endurance ride",
    start_date_local: "1998-09-05T09:00:00",
    category: "WORKOUT",
    type: "Ride",
  },
  { id: 34, name: "Club hill climb", start_date_local: "1998-09-20T10:00:00", category: "RACE_C" },
  {
    id: 35,
    name: "Evening criterium",
    start_date_local: "1998-09-02T18:00:00",
    category: "RACE_B",
  },
];

async function freshHome(plannedWorkouts: readonly unknown[]): Promise<AthleteHome> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "plan-goal-candidates-"));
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
        last_updated: "1998-09-02T06:00:00.000Z",
        freshness: "fresh",
      },
      athlete_profile: {},
      current_status: {},
      derived_metrics: {},
      recent_activities: [],
      planned_workouts: plannedWorkouts,
      wellness_data: {},
    }),
  );
  await writeFile(
    join(root, "data", ".scheduler.json"),
    JSON.stringify({
      schema_version: SCHEDULER_SCHEMA_VERSION,
      last_sync_at: "1998-09-02T06:00:00.000Z",
      next_sync_at: "1998-09-02T12:00:00.000Z",
    }),
  );
  return home;
}

function runtime(): LocalStoreRuntime {
  const ledger = createPhysicalRequestLedger({ storeLimit: 64, legacyLimit: 15, totalLimit: 79 });
  const window = async () => ({
    published: true,
    counts: ledger.snapshot(),
    legacySucceeded: true,
    droppedActivities: EMPTY_DROPPED_ACTIVITIES,
  });
  let admission = Promise.resolve();
  const runExclusive: LocalStoreRuntime["runExclusive"] = (work) => {
    const run = () => work(new AbortController().signal);
    const task = admission.then(run, run);
    admission = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  };
  return {
    athleteData: {} as never,
    currentDroppedActivities: () => EMPTY_DROPPED_ACTIVITIES,
    attemptLedgerForRun: () => ledger,
    runWindow: window,
    async runWindowAfter(work) {
      await work(new AbortController().signal, globalThis.fetch);
      return window();
    },
    runExclusive,
    runOutsideWindow: runExclusive,
    abortActiveWindow: () => () => {},
    async runActivityWrite(work) {
      return { value: await runExclusive(work), activityReadAvailable: true };
    },
    startScheduler() {},
    async close() {},
  };
}

function backend(): CoachEngine {
  return {
    chat: async () => ({ text: "ok" }),
    getCoachDecision: async () => ({ decision: null }),
    answerCoachDecision: async () => {
      throw new Error("not implemented");
    },
    skipCoachDecision: async () => {
      throw new Error("not implemented");
    },
    resumeCoachDecision: async () => {
      throw new Error("not implemented");
    },
    resetSession: async () => ({ memoryFlushed: true }),
    hasSession: async () => ({ hasSession: false }),
    getAthleteState: async () => ({}) as never,
  };
}

async function composeProduction(
  home: AthleteHome,
  intervalsApiKey: string,
  deferInitialRefresh = false,
) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  await mkdir(home.storeDir, { recursive: true });
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  stores.push(store);
  await runMigrations(store, MIGRATIONS);
  const config: Config = {
    dataSource: "store",
    llm: { provider: "anthropic", model: "synthetic", apiKey: "" },
    intervals: { apiKey: intervalsApiKey, athleteId: "synthetic" },
    telegram: { botToken: "" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 1000,
    dataDir: home.root,
  };
  const catalog = bundledAcceptedCatalog();
  const lifecycle = await createLocalCoachComposition(
    {
      env: { ENDURAGENT_HOME: home.root },
      home,
      context: { home, store, listener: inertWriterProtocolListener },
      config,
      catalog,
      readCatalog: () => catalog,
      deferInitialRefresh,
    },
    {
      bootstrap: async () => ({
        scheduler: { stop() {} },
        async runScheduledOnce() {
          return { kind: "skipped", reason: "cooldown" } as never;
        },
      }),
      createRuntime: () => runtime(),
      createBackend: () => backend(),
      assertRuntimeAthleteOwner: async () => {},
      now: () => TODAY,
    },
  );
  lifecycles.push(lifecycle);
  return lifecycle;
}

async function startCreation(lifecycle: LocalCoachComposition): Promise<PlanCreationCardModel> {
  const started = await lifecycle.operations["plan_creation.start"]({ commandId: "start" });
  if (started.status !== "started") throw new Error("Expected Plan Creation");
  return started.planCreation;
}

describe("Plan creation goal question in the composed coach", () => {
  it("offers the athlete's upcoming intervals.icu races, nearest first", async () => {
    const lifecycle = await composeProduction(
      await freshHome(syncedEvents),
      "synthetic-intervals-key",
    );

    const card = await startCreation(lifecycle);

    expect(card.openQuestion).toMatchObject({ kind: "goal-question" });
    const candidates =
      card.openQuestion?.kind === "goal-question" ? card.openQuestion.candidates : [];
    expect(candidates.map(({ candidateId: _id, ...candidate }) => candidate)).toEqual([
      { name: "Evening criterium", date: "1998-09-02", sourceLabel: "Intervals.icu event" },
      { name: "Club hill climb", date: "1998-09-20", sourceLabel: "Intervals.icu event" },
      { name: "Synthetic Gran Fondo", date: "1998-10-17", sourceLabel: "Intervals.icu event" },
    ]);
  });

  it("carries a chosen race's name and date into the answer and the Draft", async () => {
    const lifecycle = await composeProduction(
      await freshHome(syncedEvents),
      "synthetic-intervals-key",
    );
    let card = await startCreation(lifecycle);
    const race =
      card.openQuestion?.kind === "goal-question"
        ? card.openQuestion.candidates.find(
            (candidate) => candidate.name === "Synthetic Gran Fondo",
          )
        : undefined;
    if (race === undefined) throw new Error("Expected the synced race as a goal candidate");
    const answers: PlanCreationAnswerInput[] = [
      { kind: "goal", goal: { kind: "event-candidate", candidateId: race.candidateId } },
      { kind: "schedule-mode", mode: "fixed" },
      {
        kind: "availability",
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        usableWeekdays: [2, 4, 6],
      },
      { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
      { kind: "commitments", commitments: { kind: "none" } },
      { kind: "baseline", baseline: "regular" },
      { kind: "success", success: { kind: "event-finish", choice: "finish-comfortably" } },
      { kind: "restriction", restriction: { kind: "none" } },
      { kind: "ftp", ftp: { kind: "by-feel" } },
    ];
    for (const [index, answer] of answers.entries()) {
      const result = await lifecycle.operations["plan_creation.answer"]({
        commandId: `answer-${index}`,
        creationId: card.creationId,
        expectedVersion: card.version,
        answer,
      });
      if (result.status !== "answered") throw new Error(`Expected ${answer.kind} answered`);
      card = result.planCreation;
    }
    expect(card.answeredSummaries.find((summary) => summary.answerKey === "goal")).toMatchObject({
      detail: "Synthetic Gran Fondo · 17 Oct 1998 · Intervals.icu event",
    });

    const previewed = await lifecycle.operations["plan_creation.preview"]({
      commandId: "draft",
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    if (previewed.status !== "previewed") throw new Error("Expected Draft");
    const draft = previewed.planCreation.draft;
    expect(draft?.goal).toEqual({
      kind: "event",
      name: "Synthetic Gran Fondo",
      date: "1998-10-17",
    });
    expect(
      draft?.weeks.flatMap((week) => week.workouts).filter((workout) => workout.kind === "event"),
    ).toEqual([
      expect.objectContaining({ name: "Synthetic Gran Fondo", date: "1998-10-17", pinned: true }),
    ]);
  });

  it("offers the races once the desktop's deferred startup has checked the sign-in", async () => {
    const lifecycle = await composeProduction(
      await freshHome(syncedEvents),
      "synthetic-intervals-key",
      true,
    );

    await lifecycle.startInitialRefresh();
    const card = await startCreation(lifecycle);

    const candidates =
      card.openQuestion?.kind === "goal-question" ? card.openQuestion.candidates : [];
    expect(candidates.map((candidate) => candidate.name)).toEqual([
      "Evening criterium",
      "Club hill climb",
      "Synthetic Gran Fondo",
    ]);
  });

  it("offers the ten nearest races when more are synced", async () => {
    const races = Array.from({ length: 12 }, (_, index) => ({
      id: 100 + index,
      name: `Race ${String(12 - index).padStart(2, "0")}`,
      start_date_local: `1998-${index < 6 ? "10" : "09"}-${String(28 - index)}T09:00:00`,
      category: "RACE_C",
    }));
    const lifecycle = await composeProduction(await freshHome(races), "synthetic-intervals-key");

    const card = await startCreation(lifecycle);

    const candidates =
      card.openQuestion?.kind === "goal-question" ? card.openQuestion.candidates : [];
    const nearest = races
      .map((race) => race.start_date_local.slice(0, 10))
      .sort()
      .slice(0, 10);
    expect(candidates.map((candidate) => candidate.date)).toEqual(nearest);
  });

  it("offers no synced races without an intervals.icu sign-in", async () => {
    const lifecycle = await composeProduction(await freshHome(syncedEvents), "");

    const card = await startCreation(lifecycle);

    expect(card.openQuestion).toMatchObject({ kind: "goal-question", candidates: [] });
  });
});
