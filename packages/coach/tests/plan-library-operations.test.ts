import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import type { LegacyPlanSummary } from "@enduragent/coach-contract";
import { describe, expect, it, vi, onTestFinished } from "vitest";
import {
  createPlanCreationRepository,
  createPlanReconciliationRepository,
  createPlanRepository,
} from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCalendarMirrorAdapter } from "../src/planning-calendar.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import { createPlanChangeOperations } from "../src/plan-change-operations.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";
import {
  activatePlanCreation,
  FITNESS_INPUTS,
  fillPlanCreation,
  type PlanCreationTestInputs,
} from "./helpers/plan-creation-v2.js";

const id = (value: string) => `${"0".repeat(26 - value.length)}${value}`;
const today = "1998-09-02";
const INPUTS: PlanCreationTestInputs = { ...FITNESS_INPUTS, overrides: { start: today } };

async function approveFirstWeeks(
  store: Parameters<typeof createPlanCalendarOperations>[0]["store"],
  planId: string,
): Promise<void> {
  const dateKey = Number(today.replaceAll("-", ""));
  const result = await createPlanCalendarOperations({
    store,
    todayDateKey: () => dateKey,
    now: () => 904_737_600_000,
    calendarConnected: () => true,
    dateKeyOfMs: () => dateKey,
    changed: async () => undefined,
    drainIdle: async () => undefined,
    calendar: { mirror: createCalendarMirrorAdapter(() => null) },
    identity: {
      deviceId: async () => "approve-test-device",
      newUlid: () => id("990"),
      hlcStamp: () => ({ physicalMs: 904_737_600_000, counter: 0 }),
    },
    changes: NO_PLAN_CHANGES,
  })["plan.calendar"]({ action: "approve-weeks", planId, scope: { kind: "first-weeks" } });
  if (result.status !== "approved") throw new Error(`Approve refused: ${JSON.stringify(result)}`);
}

async function libraryHarness(legacyPlan?: () => Promise<LegacyPlanSummary | null>) {
  let currentToday = today;
  let connected = false;
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  const repository = createPlanCreationRepository(store);
  let sequence = 100;
  const host = createPlanCreationOperations({
    store,
    repository,
    identity: {
      deviceId: async () => "library-test-device",
      newUlid: () => id(`${++sequence}`),
      hlcStamp: () => ({ physicalMs: 883_612_800_000, counter: 0 }),
    },
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    calendarConnected: () => connected,
    legacyPlan,
    today: () => currentToday,
    todayDateKey: () => Number(currentToday.replaceAll("-", "")),
    now: () => Date.parse(`${currentToday}T12:00:00Z`),
  });
  const nextId = () => `command-${++sequence}`;
  return {
    store,
    repository,
    host,
    fill: () => fillPlanCreation(host, INPUTS, nextId),
    activate: () => activatePlanCreation(host, INPUTS, nextId),
    setConnected: (value: boolean) => {
      connected = value;
    },
    setToday: (value: string) => {
      currentToday = value;
    },
  };
}

describe("Plan library reads", () => {
  it("reads the injected legacy summary before opening the list transaction", async () => {
    const legacy = {
      name: "8-Week Plan",
      goal: "Gran Fondo",
      weeks: 8,
      sourceStatus: "draft",
      createdAt: "1998-07-04",
      targetDate: "1998-08-30",
      readOnly: true,
      source: "current-plan.json",
    } satisfies LegacyPlanSummary;
    let resolveLegacy: (value: LegacyPlanSummary | null) => void = () => {};
    const pending = new Promise<LegacyPlanSummary | null>((resolve) => {
      resolveLegacy = resolve;
    });
    const legacyPlan = vi.fn(() => pending);
    const test = await libraryHarness(legacyPlan);
    const transaction = vi.spyOn(test.store, "transaction");
    const reading = test.host["plan.list"]({});
    await vi.waitFor(() => expect(legacyPlan).toHaveBeenCalledTimes(1));
    expect(transaction).not.toHaveBeenCalled();
    resolveLegacy(legacy);
    expect((await reading).legacy).toEqual(legacy);
    expect(transaction).toHaveBeenCalledTimes(1);
    legacyPlan.mockResolvedValueOnce(null);
    expect((await test.host["plan.list"]({})).legacy).toBeNull();
    expect(legacyPlan).toHaveBeenCalledTimes(2);
  });

  it("reads the current calendar connection with an empty library", async () => {
    const test = await libraryHarness();
    const empty = { legacy: null, creation: null, active: null, closed: [] };
    await expect(test.host["plan.list"]({})).resolves.toMatchObject({
      calendarConnected: false,
      ...empty,
    });
    test.setConnected(true);
    await expect(test.host["plan.list"]({})).resolves.toMatchObject({
      calendarConnected: true,
      ...empty,
    });
    test.setConnected(false);
    expect((await test.host["plan.list"]({})).calendarConnected).toBe(false);
  });

  it("keeps library database reads constant as closed Plans are added", async () => {
    const test = await libraryHarness();
    const activated = await test.activate();
    const all = vi.spyOn(test.store, "all");
    const get = vi.spyOn(test.store, "get");
    const initial = await test.host["plan.list"]({});
    expect(initial.active?.planId).toBe(activated.planId);
    expect(initial.closed).toEqual([]);
    const initialQueries = all.mock.calls.length + get.mock.calls.length;
    expect(initialQueries).toBeGreaterThan(0);
    const reconciliation = createPlanReconciliationRepository(test.store);
    for (const number of [800, 801, 802]) {
      const planId = id(String(number));
      await test.store.run(
        `INSERT INTO plan (
          id,origin_id,name,primary_goal,start_date_key,target_date_key,status,kind,total_weeks,
          week_start_day,structure_json,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter
        ) SELECT ?,origin_id,name,primary_goal,start_date_key,target_date_key,'ended',kind,total_weeks,
          week_start_day,structure_json,created_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter
          FROM plan WHERE id=?`,
        [planId, activated.planId],
      );
      await test.store.run(
        `INSERT INTO planning_plan (
          plan_id,status,version,current_revision_number,activated_at_ms,closed_at_ms,
          close_reason,close_actor,updated_at_ms,device_id,hlc_physical_ms,hlc_counter
        ) SELECT ?,'closed',2,current_revision_number,activated_at_ms,updated_at_ms,
          'stopped',device_id,updated_at_ms,device_id,hlc_physical_ms,hlc_counter
          FROM planning_plan WHERE plan_id=?`,
        [planId, activated.planId],
      );
      await reconciliation.createOrGetJob({
        id: id(String(number + 100)),
        planId,
        kind: "cleanup",
        windowStartDateKey: 19980902,
        windowEndDateKey: 19980929,
        createdAtMs: 904_737_600_000,
      });
    }
    all.mockClear();
    get.mockClear();
    const expanded = await test.host["plan.list"]({});
    expect(expanded.active).toEqual(initial.active);
    expect(expanded.closed).toHaveLength(3);
    expect(expanded.closed.map((plan) => plan.calendar.window)).toEqual([
      { start: "1998-09-02", end: "1998-09-29" },
      { start: "1998-09-02", end: "1998-09-29" },
      { start: "1998-09-02", end: "1998-09-29" },
    ]);
    expect(all.mock.calls.length + get.mock.calls.length).toBe(initialQueries);
  });

  it("reads one snapshot while replacing the active Plan", async () => {
    const test = await libraryHarness();
    test.setToday("1998-01-01");
    const card = await test.fill();
    if (card.draft === null) throw new Error("Expected a Draft");
    const incumbentId = id("800");
    await createPlanRepository(test.store).replace(
      {
        id: incumbentId,
        originId: null,
        name: "Earlier Plan",
        primaryGoal: "Build fitness",
        startDateKey: 19971222,
        targetDateKey: 19980118,
        status: "active",
        kind: "short_race_preparation",
        totalWeeks: 4,
        weekStartDay: 1,
        structureJson: "{}",
        createdAtMs: 882_748_800_000,
        updatedAtMs: 882_748_800_000,
        deviceId: "test-device",
        hlcPhysicalMs: 882_748_800_000,
        hlcCounter: 0,
      },
      [],
    );
    await test.store.run(
      `INSERT INTO planning_plan
(plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
VALUES (?,'active',1,1,882748800000,882748800000,'test-device',882748800000,0)`,
      [incumbentId],
    );
    const transaction = vi.spyOn(test.store, "transaction");
    const get = vi.spyOn(test.store, "get");
    const readUnfinished = test.repository.readUnfinished.bind(test.repository);
    let signalEntered = () => {};
    let releaseRead = () => {};
    const entered = new Promise<void>((resolve) => {
      signalEntered = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const reader = vi.spyOn(test.repository, "readUnfinished").mockImplementationOnce(async () => {
      const creation = await readUnfinished();
      signalEntered();
      await released;
      return creation;
    });
    const before = test.host["plan.list"]({});
    await entered;
    expect(transaction).toHaveBeenCalledTimes(1);
    const activation = test.host["plan_creation.activate"]({
      commandId: "activate",
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: { planId: incumbentId, version: 1 },
      outputFingerprint: card.draft.outputFingerprint,
    });
    await vi.waitFor(() =>
      expect(get).toHaveBeenCalledWith(expect.stringContaining("FROM planning_command"), [
        "plan_creation.activate",
        "activate",
      ]),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    releaseRead();
    await expect(before).resolves.toMatchObject({
      creation: { creationId: card.creationId, status: "in-progress", step: "draft" },
      active: { planId: incumbentId, start: "1997-12-22", end: "1998-01-18", creationId: null },
      closed: [],
      changes: [],
    });
    const activated = await activation;
    if (activated.status !== "activated") throw new Error("Expected activation");
    reader.mockRestore();
    transaction.mockClear();
    const after = await test.host["plan.list"]({});
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(after).toEqual({
      calendarConnected: false,
      legacy: null,
      creation: null,
      changes: [],
      decided: [],
      changesPaused: null,
      pendingChangeCheck: null,
      active: {
        todayChoice: null,
        supportingEventCandidates: [],
        planId: activated.planId,
        version: 1,
        name: "General fitness",
        start: card.draft.start,
        end: card.draft.end,
        weeks: 4,
        status: "active",
        closeReason: null,
        closedAt: null,
        activatedAt: "1998-01-01",
        creationId: card.creationId,
        calendar: {
          status: "waiting-for-approve",
          window: null,
          currentThrough: null,
          error: null,
        },
      },
      closed: [
        {
          planId: incumbentId,
          version: 2,
          name: "Earlier Plan",
          start: "1997-12-22",
          end: "1998-01-18",
          weeks: 4,
          status: "closed",
          closeReason: "stopped",
          closedAt: "1998-01-01",
          activatedAt: "1997-12-22",
          creationId: null,
          calendar: {
            status: "waiting-for-approve",
            window: null,
            currentThrough: null,
            error: null,
          },
        },
      ],
    });
  });

  it("completes an expired Plan before listing", async () => {
    const test = await libraryHarness();
    const { planId, draft } = await test.activate();
    test.setToday(draft.end);
    expect((await test.host["plan.list"]({})).active?.planId).toBe(planId);
    test.setToday("1998-10-01");
    await expect(test.host["plan.list"]({})).resolves.toMatchObject({
      active: null,
      closed: [{ planId, closeReason: "completed" }],
    });
    expect(
      await test.store.all("SELECT * FROM planning_command WHERE command_name = 'plan.close'"),
    ).toEqual([]);
  });
});

describe("Plan library calendar projections", () => {
  it("projects pending, running, failed and verified mirror work across connection changes", async () => {
    const test = await libraryHarness();
    const { planId } = await test.activate();
    expect((await test.host["plan.list"]({})).active?.calendar).toEqual({
      status: "waiting-for-approve",
      window: null,
      currentThrough: null,
      error: null,
    });
    await approveFirstWeeks(test.store, planId);
    const repository = createPlanReconciliationRepository(test.store);
    const job = await repository.readLatestJobByWindow(planId, "mirror");
    if (job === undefined) throw new Error("Expected mirror job");
    const calendar = {
      status: "not-connected",
      window: { start: today, end: "1998-09-08" },
      currentThrough: null,
      error: null,
    };
    const read = async () => (await test.host["plan.list"]({})).active?.calendar;
    expect(await read()).toEqual(calendar);
    test.setConnected(true);
    expect(await read()).toEqual({ ...calendar, status: "pending" });
    await repository.beginAttempt(job.id, job.updatedAtMs + 1);
    expect(await read()).toEqual({ ...calendar, status: "running" });
    await repository.failJob(job.id, "calendar-list-failed", job.updatedAtMs + 2);
    expect(await read()).toEqual({
      ...calendar,
      status: "failed",
      error: "Calendar sync failed. Retry available.",
    });
    test.setConnected(false);
    expect(await read()).toEqual(calendar);
    test.setConnected(true);
    await repository.beginAttempt(job.id, job.updatedAtMs + 3);
    expect(await read()).toEqual({ ...calendar, status: "running" });
    await repository.verifyJob(job.id, job.updatedAtMs + 4);
    expect(await read()).toEqual({ ...calendar, status: "verified", currentThrough: "1998-09-08" });
    test.setConnected(false);
    expect(await read()).toEqual({ ...calendar, status: "verified", currentThrough: "1998-09-08" });
    expect((await test.host["plan.list"]({})).calendarConnected).toBe(false);
    await test.store.run("DELETE FROM plan_reconciliation_job WHERE id = ?", [job.id]);
    expect(await read()).toEqual({ ...calendar, window: null });
    test.setConnected(true);
    expect(await read()).toEqual({ ...calendar, status: "pending", window: null });
  });

  it("projects the cleanup job for a closed Plan", async () => {
    const test = await libraryHarness();
    test.setConnected(true);
    const { planId, draft } = await test.activate();
    await test.host["plan.close"]({ commandId: "close-calendar", planId, expectedVersion: 1 });
    const repository = createPlanReconciliationRepository(test.store);
    const job = await repository.readLatestJobByWindow(planId, "cleanup");
    if (job === undefined) throw new Error("Expected cleanup job");
    const calendar = {
      status: "pending",
      window: { start: "1998-09-03", end: draft.end },
      currentThrough: null,
      error: null,
    };
    expect((await test.host["plan.list"]({})).closed[0]?.calendar).toEqual(calendar);
    await repository.beginAttempt(job.id, job.updatedAtMs + 1);
    await repository.failJob(job.id, "calendar-list-failed", job.updatedAtMs + 2);
    const failed = {
      ...calendar,
      status: "failed",
      error: "Calendar cleanup failed. Retry available.",
    };
    expect((await test.host["plan.list"]({})).closed[0]?.calendar).toEqual(failed);
  });

  it.each(["mirror", "cleanup"] as const)(
    "offers retry for failed %s work in the library, past the failure budget only for cleanup",
    async (kind) => {
      const test = await libraryHarness();
      test.setConnected(true);
      const { planId } = await test.activate();
      await approveFirstWeeks(test.store, planId);
      if (kind === "cleanup") {
        await test.host["plan.close"]({ commandId: "close-calendar", planId, expectedVersion: 1 });
      }
      const repository = createPlanReconciliationRepository(test.store);
      const job = await repository.readLatestJobByWindow(planId, kind);
      if (job === undefined) throw new Error("Expected calendar job");
      const error = kind === "mirror" ? "Calendar sync failed." : "Calendar cleanup failed.";
      for (let failureCount = 1; failureCount <= 6; failureCount += 1) {
        await repository.beginAttempt(job.id, job.updatedAtMs + failureCount * 2 - 1);
        await repository.failJob(
          job.id,
          "calendar-list-failed",
          job.updatedAtMs + failureCount * 2,
        );
        const library = await test.host["plan.list"]({});
        const calendar = kind === "mirror" ? library.active?.calendar : library.closed[0]?.calendar;
        expect(calendar).toMatchObject({
          status: "failed",
          error: kind === "mirror" && failureCount >= 5 ? error : `${error} Retry available.`,
        });
      }
    },
  );

  it("shows pending again after a second Change in the verified window", async () => {
    const test = await libraryHarness();
    test.setConnected(true);
    const { planId } = await test.activate();
    await approveFirstWeeks(test.store, planId);
    let sequence = 1000;
    const changes = createPlanChangeOperations({
      eventSources: { read: async () => [] },
      ftp: createCyclingPlanFtpAdapter({
        readManual: async () => null,
        readIntervalsFtp: async () => null,
        readIntervalsEftp: async () => null,
        saveManual: async () => {},
        refreshIntervals: async () => {},
      }),
      logger: { warn: () => {} },
      calendarConnected: async () => true,
      store: test.store,
      identity: {
        deviceId: async () => "calendar-change-test-device",
        newUlid: () => id(String(++sequence)),
        hlcStamp: () => ({ physicalMs: 904_694_400_000, counter: sequence }),
      },
      crypto: globalThis.crypto,
      todayDateKey: () => 19980902,
      now: () => 904_694_400_000,
    });
    const repository = createPlanReconciliationRepository(test.store);
    for (const [index, minutes] of [60, 30].entries()) {
      const plan = (await test.host["plan.list"]({})).active;
      if (plan === null) throw new Error("Expected active Plan");
      const preview = await changes["plan_change.preview"]({
        commandId: `preview-calendar-${index}`,
        planId,
        expectedVersion: plan.version,
        intent: { kind: "longest-workout", minutes },
      });
      if (preview.status !== "previewed")
        throw new Error(`Expected preview, got ${preview.status}`);
      const result = await changes["plan_change.apply"]({
        commandId: `apply-calendar-${index}`,
        planId,
        changeId: preview.change.changeId,
        expectedVersion: plan.version,
        decision: "apply",
      });
      expect(result.status).toBe("applied");
      expect((await test.host["plan.list"]({})).active?.calendar).toEqual({
        status: "pending",
        window: { start: today, end: "1998-09-08" },
        currentThrough: null,
        error: null,
      });
      const job = await repository.readLatestJobByWindow(planId, "mirror");
      if (job === undefined) throw new Error("Expected mirror job");
      await repository.beginAttempt(job.id, job.updatedAtMs);
      await repository.verifyJob(job.id, job.updatedAtMs);
      expect((await test.host["plan.list"]({})).active?.calendar.status).toBe("verified");
    }
  });
});

describe("Plan closure", () => {
  it("exposes the active version for closure and rejects a stale version", async () => {
    const test = await libraryHarness();
    const activated = await test.activate();
    const { active } = await test.host["plan.list"]({});
    expect(active).toMatchObject({ planId: activated.planId, version: 1 });
    if (active === null) throw new Error("Expected an active Plan");

    await expect(
      test.host["plan.close"]({
        commandId: "stop-stale",
        planId: active.planId,
        expectedVersion: active.version + 1,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-version" });
    await expect(
      test.host["plan.close"]({
        commandId: "stop-current",
        planId: active.planId,
        expectedVersion: active.version,
      }),
    ).resolves.toMatchObject({ status: "closed", planId: active.planId });
    await expect(test.host["plan.list"]({})).resolves.toMatchObject({
      active: null,
      closed: [{ planId: active.planId, version: active.version + 1 }],
    });
  });

  it("closes offline and replays the command", async () => {
    const test = await libraryHarness();
    const { planId } = await test.activate();
    const request = { commandId: "stop", planId, expectedVersion: 1 };
    const result = await test.host["plan.close"](request);
    expect(result).toMatchObject({ status: "closed", planId });
    await expect(test.host["plan.close"](request)).resolves.toEqual(result);
    await expect(test.host["plan.close"]({ ...request, expectedVersion: 2 })).resolves.toEqual({
      status: "rejected",
      reason: "command-conflict",
    });
    await expect(test.host["plan.list"]({})).resolves.toMatchObject({
      active: null,
      closed: [{ planId, status: "closed", closeReason: "stopped" }],
    });
  });

  it("returns closure rejection reasons without changing an active Plan", async () => {
    const test = await libraryHarness();
    const { planId } = await test.activate();
    await expect(
      test.host["plan.close"]({ commandId: "stale", planId, expectedVersion: 2 }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-version" });
    await expect(
      test.host["plan.close"]({ commandId: "missing", planId: id("999"), expectedVersion: 1 }),
    ).resolves.toEqual({ status: "rejected", reason: "no-active-plan" });
    expect((await test.host["plan.list"]({})).active?.planId).toBe(planId);
  });
});
