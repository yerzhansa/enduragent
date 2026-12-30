import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DROPPED_ACTIVITIES,
  type CoachEngine,
  type PlanChangeEventSource,
  type PlanCreationCardModel,
  type PlanCreationInputGoal,
} from "@enduragent/coach-contract";
import { bundledAcceptedCatalog, type Config } from "@enduragent/core";
import {
  LATEST_SCHEMA_VERSION,
  SCHEDULER_SCHEMA_VERSION,
} from "@enduragent/kernel/reference/schemas";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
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
import { createGoalEventCandidateSource } from "../src/goal-event-candidate-source.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import type { CoachStoreWriterContext } from "../src/runtime.js";
import { FIXED_WEEK, setPlanCreationInputs } from "./helpers/plan-creation-v2.js";
import { holdsNoStoreLane } from "../src/store-runtime.js";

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
    id: 36,
    name: "Midweek criterium",
    start_date_local: "1998-09-09T18:00:00",
    category: "RACE_C",
  },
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
  await syncPlannedWorkouts(home, plannedWorkouts);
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

async function syncPlannedWorkouts(home: AthleteHome, plannedWorkouts: readonly unknown[]) {
  await writeFile(
    join(home.root, "data", "latest.json"),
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
      await work(new AbortController().signal, globalThis.fetch, holdsNoStoreLane);
      return window();
    },
    runExclusive,
    runOutsideWindow: (work) => runExclusive((signal) => work(signal, holdsNoStoreLane)),
    abortActiveWindow: () => () => {},
    async runActivityWrite(work) {
      return {
        value: await runExclusive((signal) => work(signal, holdsNoStoreLane)),
        activityReadAvailable: true,
      };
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

const candidatesOf = (card: PlanCreationCardModel) =>
  card.candidates.map(({ candidateId: _id, ...candidate }) => candidate);

describe("Plan creation goal candidates in the composed coach", () => {
  it("offers the athlete's upcoming intervals.icu races, nearest first, with priority and weeks away", async () => {
    const lifecycle = await composeProduction(
      await freshHome(syncedEvents),
      "synthetic-intervals-key",
    );

    const card = await startCreation(lifecycle);

    expect(card).toMatchObject({ step: "goal", goal: null });
    expect(candidatesOf(card)).toEqual([
      { name: "Evening criterium", date: "1998-09-02", priority: "B", weeksAway: 1 },
      { name: "Midweek criterium", date: "1998-09-09", priority: "C", weeksAway: 1 },
      { name: "Club hill climb", date: "1998-09-20", priority: "C", weeksAway: 2 },
      { name: "Synthetic Gran Fondo", date: "1998-10-17", priority: "A", weeksAway: 6 },
    ]);
  });

  it("carries a chosen race's name and date into the Draft as its pinned event", async () => {
    const lifecycle = await composeProduction(
      await freshHome(syncedEvents),
      "synthetic-intervals-key",
    );
    const started = await startCreation(lifecycle);
    const race = started.candidates.find((candidate) => candidate.name === "Synthetic Gran Fondo");
    if (race === undefined) throw new Error("Expected the synced race as a goal candidate");
    let sequence = 0;
    const goal: PlanCreationInputGoal = { kind: "event-candidate", candidateId: race.candidateId };

    const card = await setPlanCreationInputs(
      lifecycle.operations,
      started,
      {
        goal,
        week: { ...FIXED_WEEK, mode: "fixed", usableWeekdays: [2, 4, 6] },
        limits: { rules: [] },
      },
      () => `candidate-${++sequence}`,
    );

    expect(card.goal).toEqual(goal);
    expect(card.draft?.goal).toEqual({
      kind: "event",
      name: "Synthetic Gran Fondo",
      date: "1998-10-17",
    });
    expect(card.draft?.weeks).toHaveLength(race.weeksAway);
    expect(
      card.draft?.weeks
        .flatMap((week) => week.workouts)
        .filter((workout) => workout.kind === "event"),
    ).toEqual([
      expect.objectContaining({ name: "Synthetic Gran Fondo", date: "1998-10-17", pinned: true }),
    ]);
  });

  it("rebuilds the Draft on the chosen race's new date after intervals.icu moves it, and activate says the Draft changed", async () => {
    const home = await freshHome(syncedEvents);
    const lifecycle = await composeProduction(home, "synthetic-intervals-key");
    const started = await startCreation(lifecycle);
    const race = started.candidates.find((candidate) => candidate.name === "Synthetic Gran Fondo");
    if (race === undefined) throw new Error("Expected the synced race as a goal candidate");
    let sequence = 0;
    const shown = await setPlanCreationInputs(
      lifecycle.operations,
      started,
      {
        goal: { kind: "event-candidate", candidateId: race.candidateId },
        week: { ...FIXED_WEEK, mode: "fixed", usableWeekdays: [2, 4, 6] },
        limits: { rules: [] },
      },
      () => `moved-race-${++sequence}`,
    );
    const activate = (commandId: string, outputFingerprint: string) =>
      lifecycle.operations["plan_creation.activate"]({
        commandId,
        creationId: shown.creationId,
        expectedVersion: shown.version,
        incumbent: null,
        outputFingerprint,
      });

    await syncPlannedWorkouts(
      home,
      syncedEvents.map((event) =>
        event.id === 32 ? { ...event, start_date_local: "1998-10-24T07:00:00" } : event,
      ),
    );
    const read = await lifecycle.operations.listPlanningRequests?.({ chatId: "desktop" });
    const changed = await activate("activate-shown", shown.draft?.outputFingerprint ?? "");

    const moved = { kind: "event", name: "Synthetic Gran Fondo", date: "1998-10-24" };
    expect(read?.planCreation?.candidates).toContainEqual(
      expect.objectContaining({ candidateId: race.candidateId, date: "1998-10-24" }),
    );
    expect(read?.planCreation?.draft?.goal).toEqual(moved);
    expect(
      read?.planCreation?.draft?.weeks
        .flatMap((week) => week.workouts)
        .filter((workout) => workout.kind === "event"),
    ).toEqual([expect.objectContaining({ name: "Synthetic Gran Fondo", date: "1998-10-24" })]);
    expect(changed).toMatchObject({
      status: "draft-changed",
      planCreation: { draft: { goal: moved } },
    });
    await expect(
      activate("activate-moved", read?.planCreation?.draft?.outputFingerprint ?? ""),
    ).resolves.toMatchObject({ status: "activated" });
  });

  it("keeps the chosen race and its Draft when intervals.icu no longer lists the race", async () => {
    const home = await freshHome(syncedEvents);
    const lifecycle = await composeProduction(home, "synthetic-intervals-key");
    const started = await startCreation(lifecycle);
    const race = started.candidates.find((candidate) => candidate.name === "Synthetic Gran Fondo");
    if (race === undefined) throw new Error("Expected the synced race as a goal candidate");
    let sequence = 0;
    const shown = await setPlanCreationInputs(
      lifecycle.operations,
      started,
      {
        goal: { kind: "event-candidate", candidateId: race.candidateId },
        week: { ...FIXED_WEEK, mode: "fixed", usableWeekdays: [2, 4, 6] },
        limits: { rules: [] },
      },
      () => `removed-race-${++sequence}`,
    );

    await syncPlannedWorkouts(
      home,
      syncedEvents.filter((event) => event.id !== 32),
    );
    const read = await lifecycle.operations.listPlanningRequests?.({ chatId: "desktop" });

    expect(read?.planCreation).toEqual(shown);
  });

  it("shows a listed race's new date and priority after intervals.icu changes it, nearest first", async () => {
    const home = await freshHome(syncedEvents);
    const lifecycle = await composeProduction(home, "synthetic-intervals-key");
    await startCreation(lifecycle);

    await syncPlannedWorkouts(
      home,
      syncedEvents.map((event) =>
        event.id === 36
          ? { ...event, start_date_local: "1998-09-27T18:00:00", category: "RACE_A" }
          : event,
      ),
    );
    const read = await lifecycle.operations.listPlanningRequests?.({ chatId: "desktop" });

    expect(read?.planCreation?.candidates.map(({ candidateId: _id, ...race }) => race)).toEqual([
      { name: "Evening criterium", date: "1998-09-02", priority: "B", weeksAway: 1 },
      { name: "Club hill climb", date: "1998-09-20", priority: "C", weeksAway: 2 },
      { name: "Midweek criterium", date: "1998-09-27", priority: "A", weeksAway: 3 },
      { name: "Synthetic Gran Fondo", date: "1998-10-17", priority: "A", weeksAway: 6 },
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

    expect(card.candidates.map((candidate) => candidate.name)).toEqual([
      "Evening criterium",
      "Midweek criterium",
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

    const nearest = races
      .map((race) => race.start_date_local.slice(0, 10))
      .sort()
      .slice(0, 10);
    expect(card.candidates.map((candidate) => candidate.date)).toEqual(nearest);
  });

  it("offers no synced races without an intervals.icu sign-in", async () => {
    const lifecycle = await composeProduction(await freshHome(syncedEvents), "");

    const card = await startCreation(lifecycle);

    expect(card.candidates).toEqual([]);
  });
});

describe("Goal candidates from synced races", () => {
  const race = (
    providerId: string,
    name: string,
    date: string,
    category: PlanChangeEventSource["category"],
  ): PlanChangeEventSource => ({
    providerId,
    sourceRevision: "0".repeat(64),
    name,
    date,
    category,
  });

  it("drops past races, sorts by date, name and provider, and maps each race priority", async () => {
    const source = createGoalEventCandidateSource({
      eventSources: {
        read: async () => [
          race("5", "Autumn classic", "1998-10-04", "RACE_A"),
          race("4", "Hill climb", "1998-09-13", "RACE_B"),
          race("3", "Criterium", "1998-09-13", "RACE_C"),
          race("2", "Criterium", "1998-09-13", "RACE_A"),
          race("1", "Season opener", "1998-09-01", "RACE_A"),
          race("6", "Today's crit", "1998-09-02", "RACE_B"),
        ],
      },
      today: () => "1998-09-02",
    });

    await expect(source.read()).resolves.toEqual([
      { providerId: "6", name: "Today's crit", date: "1998-09-02", priority: "B" },
      { providerId: "2", name: "Criterium", date: "1998-09-13", priority: "A" },
      { providerId: "3", name: "Criterium", date: "1998-09-13", priority: "C" },
      { providerId: "4", name: "Hill climb", date: "1998-09-13", priority: "B" },
      { providerId: "5", name: "Autumn classic", date: "1998-10-04", priority: "A" },
    ]);
  });
});

describe("Setting a race as the goal", () => {
  const UNKNOWN_CANDIDATE = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

  async function creation() {
    const store = openSqliteStorage(":memory:");
    stores.push(store);
    await runMigrations(store, MIGRATIONS);
    let sequence = 100;
    let today = "1998-09-02";
    const host = createPlanCreationOperations({
      store,
      repository: createPlanCreationRepository(store),
      identity: {
        deviceId: async () => "goal-candidates-device",
        newUlid: () => String(++sequence).padStart(26, "0"),
        hlcStamp: () => ({ physicalMs: 904_737_600_000, counter: sequence }),
      },
      crypto: globalThis.crypto,
      eventCandidates: {
        read: async () => [
          { name: "Club race", date: "1998-09-05", priority: null },
          { name: "Autumn race", date: "1998-09-20", priority: "B" },
        ],
      },
      eventSources: { read: async () => [] },
      today: () => today,
      todayDateKey: () => Number(today.replaceAll("-", "")),
      now: () => 904_737_600_000,
    });
    const started = await host["plan_creation.start"]({ commandId: "start" });
    if (started.status !== "started") throw new Error("Expected a creation");
    const card = started.planCreation;
    return {
      host,
      card,
      setToday: (next: string) => {
        today = next;
      },
      setGoal: (value: PlanCreationInputGoal) =>
        host["plan_creation.set"]({
          commandId: `goal-${++sequence}`,
          creationId: card.creationId,
          expectedVersion: card.version,
          key: "goal",
          value,
        }),
    };
  }

  it("lists a race with no priority as none, a race this week as 1 week away, and a race that has passed as 0 weeks away", async () => {
    const test = await creation();
    expect(candidatesOf(test.card)).toEqual([
      { name: "Club race", date: "1998-09-05", priority: null, weeksAway: 1 },
      { name: "Autumn race", date: "1998-09-20", priority: "B", weeksAway: 2 },
    ]);

    test.setToday("1998-09-07");
    const later = await test.host.readCard();

    expect(later === null ? [] : candidatesOf(later)).toEqual([
      { name: "Club race", date: "1998-09-05", priority: null, weeksAway: 0 },
      { name: "Autumn race", date: "1998-09-20", priority: "B", weeksAway: 2 },
    ]);
  });

  it("takes a listed race as the goal", async () => {
    const test = await creation();
    const candidateId = test.card.candidates[1]?.candidateId ?? "";

    const result = await test.setGoal({ kind: "event-candidate", candidateId });

    expect(result).toMatchObject({
      status: "set",
      planCreation: { goal: { kind: "event-candidate", candidateId }, step: "week" },
    });
  });

  it.each([
    ["a race the card does not list", { kind: "event-candidate", candidateId: UNKNOWN_CANDIDATE }],
    [
      "a typed race dated yesterday",
      { kind: "event-manual", name: "Late race", date: "1998-09-01" },
    ],
  ] satisfies readonly [string, PlanCreationInputGoal][])(
    "refuses %s and keeps the card as it was",
    async (_label, goal) => {
      const test = await creation();

      expect(await test.setGoal(goal)).toEqual({
        status: "rejected",
        reason: "invalid-input",
        planCreation: test.card,
      });
    },
  );

  it("takes a typed race dated today", async () => {
    const test = await creation();
    const goal: PlanCreationInputGoal = {
      kind: "event-manual",
      name: "Same-day race",
      date: "1998-09-02",
    };

    expect(await test.setGoal(goal)).toMatchObject({ status: "set", planCreation: { goal } });
  });
});
