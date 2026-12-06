import { todayInTZ } from "@enduragent/engine/sport";
import { createNodeCrypto } from "@enduragent/kernel-node/ingest";
import type { PlanCreationWeek } from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import { describe, expect, it, vi, onTestFinished } from "vitest";
import {
  createPlanCreationRepository,
  createPlanRepository,
  createPlanningRequestRepository,
  PlanCreationStoreError,
  type PlanCreationRepository,
  type PlanCreationSnapshot,
} from "@enduragent/kernel/planning";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import {
  createChatPlanOutboxRepository,
  runMigrations,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { landIcuRideSettings } from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { createPlanningReadService } from "../src/planning-read-service.js";
import { createPlanningRequestDeliveryService } from "../src/planning-request-delivery.js";
import {
  activatePlanCreation,
  activatePlanCreationCard,
  FITNESS_GOAL,
  FITNESS_INPUTS,
  FIXED_WEEK,
  fillPlanCreation,
  setPlanCreationInputs,
  startPlanCreation,
  type PlanCreationTestInputs,
} from "./helpers/plan-creation-v2.js";

const unusedStore = () => {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  void store.exec(
    "CREATE TABLE planning_command (command_name TEXT, command_id TEXT, request_digest TEXT, status TEXT, result_json TEXT, created_at_ms INTEGER,aggregate_refs_json TEXT,error_code TEXT,error_json TEXT,version INTEGER,updated_at_ms INTEGER,device_id TEXT,hlc_physical_ms INTEGER,hlc_counter INTEGER)",
  );
  return store;
};

const id = (value: string) => `${"0".repeat(26 - value.length)}${value}`;
const today = "1998-09-02";
const candidateSource = { name: "Tour", date: "1998-10-18", priority: null };
const INPUTS: PlanCreationTestInputs = { ...FITNESS_INPUTS, overrides: { start: today } };
const FLEXIBLE_WEEK: PlanCreationWeek = {
  mode: "flexible",
  weeklyHoursLimit: 8,
  longestWorkoutHours: 3,
  baseline: "regular",
  source: { kind: "athlete" },
};

const snapshot = (version = 1): PlanCreationSnapshot => ({
  id: id("1"),
  status: "in-progress",
  currentDraft: null,
  pendingCheckJson: null,
  version,
  seed: { schemaVersion: 1, eventCandidates: [] },
  createdAtMs: 883_612_800_000,
  updatedAtMs: 883_612_800_000,
  answers: [],
});

const unused = async (): Promise<never> => {
  throw new Error("unused");
};

function stubbedHost(repository: Partial<PlanCreationRepository>) {
  let sequence = 8;
  return createPlanCreationOperations({
    store: unusedStore(),
    repository: {
      activate: unused,
      readUnfinished: async () => undefined,
      start: unused,
      recordAnswer: unused,
      discard: unused,
      ...repository,
    },
    identity: {
      deviceId: async () => "test-device",
      newUlid: () => id(`${++sequence}`),
      hlcStamp: () => ({ physicalMs: 883_612_800_000, counter: 0 }),
    },
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => [candidateSource] },
    eventSources: { read: async () => [] },
    today: () => today,
  });
}

async function creationHarness() {
  let currentToday = today;
  let connected = false;
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  const repository = createPlanCreationRepository(store);
  let sequence = 100;
  const hostInput = {
    store,
    repository,
    identity: {
      deviceId: async () => "creation-test-device",
      newUlid: () => id(`${++sequence}`),
      hlcStamp: () => ({ physicalMs: 883_612_800_000, counter: 0 }),
    },
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => [candidateSource] },
    eventSources: { read: async () => [] },
    calendarConnected: () => connected,
    ftp: { athleteId: () => "i1998" },
    today: () => currentToday,
    todayDateKey: () => Number(currentToday.replaceAll("-", "")),
    now: () => Date.parse(`${currentToday}T12:00:00Z`),
  };
  const host = createPlanCreationOperations(hostInput);
  const nextId = () => `command-${++sequence}`;
  return {
    store,
    repository,
    host,
    nextId,
    restore: (overrides: Partial<typeof hostInput> = {}) =>
      createPlanCreationOperations({ ...hostInput, ...overrides }),
    fill: (inputs = INPUTS) => fillPlanCreation(host, inputs, nextId),
    activate: (inputs = INPUTS) => activatePlanCreation(host, inputs, nextId),
    setConnected: (value: boolean) => {
      connected = value;
    },
    setToday: (value: string) => {
      currentToday = value;
    },
  };
}

const creationRows = async (store: SqlStore) => ({
  creations: await store.all("SELECT * FROM plan_creation"),
  answers: await store.all("SELECT * FROM plan_creation_answer"),
  commands: await store.all("SELECT * FROM planning_command"),
  drafts: await store.all("SELECT * FROM plan_creation_draft_revision"),
});

describe("Plan Creation operations", () => {
  it("maps start outcomes, invalid event candidates, stale versions, and command conflicts", async () => {
    let current: PlanCreationSnapshot | undefined;
    let call = 0;
    const outcomes = ["created", "resumed", "replayed"] as const;
    const start = vi.fn<PlanCreationRepository["start"]>(async (input) => {
      if (input.command.commandId === "conflict") {
        throw new PlanCreationStoreError("command-conflict");
      }
      current ??= snapshot();
      return { outcome: outcomes[call++] ?? "replayed", snapshot: current };
    });
    const host = stubbedHost({
      readUnfinished: async () => current,
      start,
      recordAnswer: async () => {
        throw new PlanCreationStoreError("stale-version");
      },
    });
    await expect(host["plan_creation.start"]({ commandId: "one" })).resolves.toMatchObject({
      outcome: "created",
    });
    await expect(host["plan_creation.start"]({ commandId: "two" })).resolves.toMatchObject({
      outcome: "resumed",
    });
    await expect(host["plan_creation.start"]({ commandId: "three" })).resolves.toMatchObject({
      outcome: "resumed",
    });
    await expect(host["plan_creation.start"]({ commandId: "conflict" })).resolves.toEqual({
      status: "rejected",
      reason: "command-conflict",
    });
    expect(start.mock.calls[0]?.[0].seed.eventCandidates).toEqual([
      { candidateId: id("9"), name: "Tour", date: "1998-10-18" },
    ]);
    await expect(
      host["plan_creation.set"]({
        commandId: "candidate",
        creationId: id("1"),
        expectedVersion: 1,
        key: "goal",
        value: { kind: "event-candidate", candidateId: id("7") },
      }),
    ).resolves.toMatchObject({ reason: "invalid-input" });
    await expect(
      host["plan_creation.set"]({
        commandId: "stale",
        creationId: id("1"),
        expectedVersion: 2,
        key: "goal",
        value: FITNESS_GOAL,
      }),
    ).resolves.toMatchObject({ reason: "stale-version" });
    await expect(
      host["plan_creation.set"]({
        commandId: "raced",
        creationId: id("1"),
        expectedVersion: 1,
        key: "goal",
        value: FITNESS_GOAL,
      }),
    ).resolves.toMatchObject({
      status: "rejected",
      reason: "stale-version",
      planCreation: { creationId: id("1"), version: 1 },
    });
  });

  it("maps every discard outcome and projects the current Card on rejection", async () => {
    let current: PlanCreationSnapshot | undefined = snapshot();
    let discardError: PlanCreationStoreError | Error | undefined;
    const readUnfinished = vi.fn(async () => current);
    const discard = vi.fn<PlanCreationRepository["discard"]>(async () => {
      if (discardError !== undefined) throw discardError;
      current = undefined;
      return { outcome: "discarded" };
    });
    const host = stubbedHost({ readUnfinished, discard });
    const request = { commandId: "discard", creationId: id("1"), expectedVersion: 1 };

    await expect(host["plan_creation.discard"](request)).resolves.toEqual({
      status: "discarded",
    });
    expect(readUnfinished).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledWith({
      command: {
        commandId: "discard",
        requestDigest: expect.stringMatching(/^[0-9a-f]{64}$/u),
        nowMs: 883_612_800_000,
        deviceId: "test-device",
        hlcPhysicalMs: 883_612_800_000,
        hlcCounter: 0,
      },
      creationId: id("1"),
      expectedVersion: 1,
    });
    await expect(host.readCard()).resolves.toBeNull();

    readUnfinished.mockClear();
    await expect(host["plan_creation.discard"](request)).resolves.toEqual({
      status: "discarded",
    });
    expect(readUnfinished).not.toHaveBeenCalled();

    current = snapshot(2);
    discardError = new PlanCreationStoreError("stale-version");
    await expect(host["plan_creation.discard"](request)).resolves.toMatchObject({
      status: "rejected",
      reason: "stale-version",
      planCreation: { creationId: id("1"), version: 2 },
    });

    discardError = new PlanCreationStoreError("command-conflict");
    await expect(host["plan_creation.discard"](request)).resolves.toMatchObject({
      status: "rejected",
      reason: "command-conflict",
      planCreation: { creationId: id("1"), version: 2 },
    });

    discardError = new PlanCreationStoreError("no-unfinished-creation");
    current = { ...snapshot(), id: id("7") };
    await expect(host["plan_creation.discard"](request)).resolves.toMatchObject({
      status: "rejected",
      reason: "no-unfinished-creation",
      planCreation: { creationId: id("7"), version: 1 },
    });

    current = undefined;
    await expect(host["plan_creation.discard"](request)).resolves.toEqual({
      status: "rejected",
      reason: "no-unfinished-creation",
      planCreation: null,
    });

    discardError = new Error("unexpected");
    await expect(host["plan_creation.discard"](request)).rejects.toThrow("unexpected");
  });
});

describe("Plan Creation read projections", () => {
  it("keeps reads and rejections from writing", async () => {
    const test = await creationHarness();
    const card = await setPlanCreationInputs(
      test.host,
      await startPlanCreation(test.host, "start"),
      { goal: FITNESS_GOAL },
      test.nextId,
    );
    const before = await creationRows(test.store);
    const restored = test.restore();
    const crypto = createNodeCrypto();
    const delivery = createPlanningRequestDeliveryService({
      outbox: createChatPlanOutboxRepository(test.store, crypto),
      requests: createPlanningRequestRepository(test.store, crypto),
      readPlanCreationCard: restored.readCard,
    });
    const listPlanningRequests = delivery.listPlanningRequests;
    if (listPlanningRequests === undefined) throw new Error("Expected planning request reader");
    await expect(test.host.readCard()).resolves.toEqual(card);
    await expect(restored.readCard()).resolves.toEqual(card);
    await expect(listPlanningRequests({ chatId: "read-test-chat" })).resolves.toMatchObject({
      planCreation: card,
    });
    await expect(restored["plan.list"]({})).resolves.toMatchObject({ creation: card });
    await expect(
      restored["plan_creation.set"]({
        commandId: "stale-set",
        creationId: card.creationId,
        expectedVersion: card.version - 1,
        key: "week",
        value: FIXED_WEEK,
      }),
    ).resolves.toMatchObject({ status: "rejected", reason: "stale-version" });
    await expect(
      restored["plan_creation.preview"]({
        creationId: card.creationId,
        expectedVersion: card.version,
      }),
    ).resolves.toMatchObject({ status: "rejected", reason: "not-ready" });
    await expect(
      restored["plan_creation.discard"]({
        commandId: "stale-discard",
        creationId: card.creationId,
        expectedVersion: card.version - 1,
      }),
    ).resolves.toMatchObject({ status: "rejected", reason: "stale-version" });
    expect(await creationRows(test.store)).toEqual(before);
  });

  it("projects the connected calendar window using the planning timezone date", async () => {
    const test = await creationHarness();
    await startPlanCreation(test.host, "start");
    expect((await test.host.readCard())?.calendarWindow).toBeNull();
    test.setConnected(true);
    test.setToday(todayInTZ("America/Los_Angeles", new Date("1998-09-02T01:00:00Z")));
    expect((await test.host.readCard())?.calendarWindow).toEqual({
      startDate: "1998-09-01",
      endDate: "1998-09-07",
    });
    expect((await test.host["plan.list"]({})).creation?.calendarWindow).toEqual({
      startDate: "1998-09-01",
      endDate: "1998-09-07",
    });
  });

  it("tells the card which FTP intervals.icu holds", async () => {
    const test = await creationHarness();
    await startPlanCreation(test.host, "start");
    expect((await test.host.readCard())?.ftp).toEqual({ kind: "none", reason: "not-connected" });
    test.setConnected(true);
    expect((await test.host.readCard())?.ftp).toEqual({ kind: "none", reason: "no-ride-settings" });
    await landIcuRideSettings(test.store, {
      id: 77,
      ftp: 210,
      indoorFtp: null,
      updated: "1998-08-01T08:00:00.000+00:00",
    });
    expect((await test.host.readCard())?.ftp).toEqual({ kind: "intervals", watts: 210 });
    expect((await test.host["plan.list"]({})).creation?.ftp).toEqual({
      kind: "intervals",
      watts: 210,
    });
  });
});

describe("Plan Creation command replay", () => {
  it("replays start and set results at their recorded versions without writing", async () => {
    const test = await creationHarness();
    const startRequest = { commandId: "recorded-start" };
    const started = await test.host["plan_creation.start"](startRequest);
    if (started.status !== "started") throw new Error("Expected creation");
    const setRequest = {
      commandId: "recorded-goal",
      creationId: started.planCreation.creationId,
      expectedVersion: started.planCreation.version,
      key: "goal",
      value: FITNESS_GOAL,
    } as const;
    const goal = await test.host["plan_creation.set"](setRequest);
    if (goal.status !== "set") throw new Error("Expected the goal");
    const filled = await setPlanCreationInputs(test.host, goal.planCreation, INPUTS, test.nextId);
    expect(filled.step).toBe("draft");
    const rows = await creationRows(test.store);

    await expect(test.host["plan_creation.start"](startRequest)).resolves.toEqual(started);
    await expect(test.host["plan_creation.set"](setRequest)).resolves.toEqual(goal);
    expect(goal.planCreation).toMatchObject({ step: "week", draft: null });
    expect(await creationRows(test.store)).toEqual(rows);
    await expect(
      test.host["plan_creation.set"]({
        ...setRequest,
        value: { kind: "focus", focus: "general", weeks: 8 },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "command-conflict", planCreation: filled });
  });

  it.each(["discarded", "activated"] as const)(
    "returns the original start after %s and another start",
    async (terminal) => {
      const test = await creationHarness();
      const started = await test.host["plan_creation.start"]({ commandId: "start" });
      if (started.status !== "started") throw new Error("Expected creation");
      const resumed = await test.host["plan_creation.start"]({ commandId: "resume" });
      expect(resumed).toMatchObject({ status: "started", outcome: "resumed" });
      const setRequest = {
        commandId: "original-goal",
        creationId: started.planCreation.creationId,
        expectedVersion: started.planCreation.version,
        key: "goal",
        value: FITNESS_GOAL,
      } as const;
      const goal = await test.host["plan_creation.set"](setRequest);
      if (goal.status !== "set") throw new Error("Expected the goal");
      const card = await setPlanCreationInputs(test.host, goal.planCreation, INPUTS, test.nextId);
      if (terminal === "discarded") {
        await test.host["plan_creation.discard"]({
          commandId: "discard",
          creationId: card.creationId,
          expectedVersion: card.version,
        });
      } else {
        await activatePlanCreationCard(test.host, card, test.nextId);
      }
      const next = await test.host["plan_creation.start"]({ commandId: "next" });
      if (next.status !== "started") throw new Error("Expected next creation");
      const before = await test.store.all("SELECT * FROM plan_creation");
      const unavailable = () => {
        throw new Error("Replay must use the recorded result");
      };
      const restarted = test.restore({ eventCandidates: { read: unavailable } });
      await expect(restarted["plan_creation.start"]({ commandId: "start" })).resolves.toEqual(
        started,
      );
      await expect(test.host["plan_creation.start"]({ commandId: "resume" })).resolves.toEqual(
        resumed,
      );
      await expect(test.host["plan_creation.set"](setRequest)).resolves.toEqual({
        status: "rejected",
        reason: "no-unfinished-creation",
        planCreation: next.planCreation,
      });
      await expect(
        test.host["plan_creation.set"]({
          ...setRequest,
          creationId: next.planCreation.creationId,
        }),
      ).resolves.toEqual({
        status: "rejected",
        reason: "command-conflict",
        planCreation: next.planCreation,
      });
      expect(await test.repository.readUnfinished()).toMatchObject({
        id: next.planCreation.creationId,
      });
      expect(await test.store.all("SELECT * FROM plan_creation")).toEqual(before);
    },
  );
});

describe("Plan Creation preview", () => {
  it("rejects incomplete, stale, and missing creations without storing a revision", async () => {
    const test = await creationHarness();
    const card = await startPlanCreation(test.host, "start");
    const request = { creationId: card.creationId, expectedVersion: card.version };
    await expect(test.host["plan_creation.preview"](request)).resolves.toMatchObject({
      reason: "not-ready",
      planCreation: { step: "goal" },
    });
    await expect(
      test.host["plan_creation.preview"]({ ...request, expectedVersion: 10 }),
    ).resolves.toMatchObject({ reason: "stale-version" });
    await expect(
      test.host["plan_creation.preview"]({ ...request, creationId: id("999") }),
    ).resolves.toMatchObject({ reason: "no-unfinished-creation" });
    await test.host["plan_creation.discard"]({ ...request, commandId: "discard" });
    await expect(test.host["plan_creation.preview"](request)).resolves.toMatchObject({
      reason: "no-unfinished-creation",
      planCreation: null,
    });
    expect(await test.store.all("SELECT * FROM plan_creation_draft_revision")).toEqual([]);
  });
});

describe("Plan Creation activation", () => {
  it("starts the replacement calendar window tomorrow in the planning timezone", async () => {
    const test = await creationHarness();
    await test.activate();
    test.setConnected(true);
    test.setToday(todayInTZ("America/Los_Angeles", new Date("1998-09-03T01:00:00Z")));
    const started = await test.host["plan_creation.start"]({ commandId: "replacement-window" });
    expect(started).toMatchObject({
      status: "started",
      planCreation: { calendarWindow: { startDate: "1998-09-03", endDate: "1998-09-08" } },
    });
    expect((await test.host.readCard())?.calendarWindow).toEqual({
      startDate: "1998-09-03",
      endDate: "1998-09-08",
    });
    test.setConnected(false);
    expect((await test.host.readCard())?.calendarWindow).toBeNull();
  });

  it("activates dated Workouts, removes the Chat card, and exposes the Plan to readers", async () => {
    const test = await creationHarness();
    const { result, draft, card } = await test.activate();
    expect(result).toEqual({
      status: "activated",
      creationId: card.creationId,
      planId: expect.any(String),
      closedPlanId: null,
      activatedAt: today,
    });
    await expect(test.host.readCard()).resolves.toBeNull();
    await expect(test.repository.readUnfinished()).resolves.toBeUndefined();
    const plans = createPlanRepository(test.store);
    await expect(plans.readLatest()).resolves.toMatchObject({
      id: result.planId,
      name: "General fitness",
      primaryGoal: "General fitness",
      status: "active",
      startDateKey: Number(draft.start.replaceAll("-", "")),
      targetDateKey: Number(draft.end.replaceAll("-", "")),
    });
    const draftWorkouts = draft.weeks.flatMap((week) => week.workouts);
    const workouts = await plans.readWorkouts(result.planId);
    expect(workouts).toHaveLength(draftWorkouts.length);
    expect(workouts.map((workout) => JSON.parse(workout.structureJson))).toEqual(draftWorkouts);
    for (const workout of workouts)
      expect(JSON.parse(workout.structureJson).content).toMatchObject({
        version: 1,
        load: expect.any(Number),
      });
    const model = await createPlanningReadService({
      store: test.store,
      timezone: "UTC",
      now: () => Date.parse(`${draft.start}T12:00:00Z`),
    }).getPlanningReadModel({});
    expect(model).toMatchObject({
      status: "ready",
      plan: { id: result.planId, currentWeek: 1, totalWeeks: 4, phase: null },
    });
    if (model.status !== "ready") throw new Error("Expected active Plan");
    expect(model.plan.workouts.map((workout) => workout.name)).toEqual(
      draft.weeks[0]?.workouts.map((workout) => workout.name),
    );
  });

  it("activates a Base Plan within its window and retains the later Event Goal in its snapshot", async () => {
    const test = await creationHarness();
    const { draft, planId } = await test.activate({
      ...FITNESS_INPUTS,
      goal: { kind: "event-manual", name: "Spring Tour", date: "1999-05-16" },
    });
    expect(draft).toMatchObject({
      spanKind: "Base Plan",
      goal: { name: "Spring Tour", date: "1999-05-16" },
    });
    expect(draft.weeks).toHaveLength(12);
    await expect(createPlanRepository(test.store).readLatest()).resolves.toMatchObject({
      id: planId,
      name: "Spring Tour",
      targetDateKey: Number(draft.end.replaceAll("-", "")),
      kind: "full_plan",
      totalWeeks: 12,
    });
    expect(Number(draft.end.replaceAll("-", ""))).toBeLessThan(19990516);
    expect(
      await test.store.all("SELECT snapshot_json FROM plan_revision WHERE plan_id = ?", [planId]),
    ).toEqual([{ snapshot_json: canonicalJson(draft) }]);
  });

  it("keeps undated flexible Workouts in the revision snapshot", async () => {
    const test = await creationHarness();
    const { draft, planId } = await test.activate({ ...INPUTS, week: FLEXIBLE_WEEK });
    expect(draft.weeks.flatMap((week) => week.workouts).length).toBeGreaterThan(0);
    expect(await test.store.all("SELECT * FROM plan_workout")).toEqual([]);
    expect(
      await test.store.all("SELECT snapshot_json FROM plan_revision WHERE plan_id = ?", [planId]),
    ).toEqual([{ snapshot_json: canonicalJson(draft) }]);
    await expect(test.host.readCard()).resolves.toBeNull();
  });

  it("replays the original Plan and host date and rejects changed command input", async () => {
    const test = await creationHarness();
    const card = await test.fill();
    if (card.draft === null) throw new Error("Expected a Draft");
    const request = {
      commandId: "activate",
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
      outputFingerprint: card.draft.outputFingerprint,
    };
    const first = await test.host["plan_creation.activate"](request);
    expect(first).toMatchObject({ status: "activated", activatedAt: today });
    const plans = await test.store.all("SELECT * FROM plan");
    const workouts = await test.store.all("SELECT * FROM plan_workout");
    test.setToday("1998-09-03");
    await expect(test.host["plan_creation.activate"](request)).resolves.toEqual(first);
    await expect(
      test.host["plan_creation.activate"]({
        ...request,
        expectedVersion: request.expectedVersion + 1,
      }),
    ).rejects.toMatchObject({ code: "command-conflict" });
    expect(await test.store.all("SELECT * FROM plan")).toEqual(plans);
    expect(await test.store.all("SELECT * FROM plan_workout")).toEqual(workouts);
    await expect(test.host.readCard()).resolves.toBeNull();
  });

  it("rejects a stale version without creating a Plan", async () => {
    const test = await creationHarness();
    const card = await test.fill();
    if (card.draft === null) throw new Error("Expected a Draft");
    await expect(
      test.host["plan_creation.activate"]({
        commandId: "activate",
        creationId: card.creationId,
        expectedVersion: card.version - 1,
        incumbent: null,
        outputFingerprint: card.draft.outputFingerprint,
      }),
    ).rejects.toMatchObject({ code: "version-conflict" });
    expect(await test.store.all("SELECT * FROM plan")).toEqual([]);
    await expect(test.host.readCard()).resolves.toEqual(card);
  });
});
