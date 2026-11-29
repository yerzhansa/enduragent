import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  PlanCalendarRpcResultSchema,
  type PlanCalendarRpcParams,
  type PlanChangeIntent,
  type PlanCreationAnswerInput,
  type PlanCreationCardModel,
} from "@enduragent/coach-contract";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  createFakeIcuSportSettings,
  FAKE_SETTINGS_EXTRA,
  landIcuEstimate,
  landIcuRideSettings,
} from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import { checkFtp } from "../src/one-ftp.js";
import type { IcuSportSettingsPort } from "../src/one-ftp-icu.js";
import { createPlanChangeOperations } from "../src/plan-change-operations.js";
import { createStoredFtpTestResults } from "../src/one-ftp-tests.js";
import { createPlanCalendarDrain } from "../src/plan-calendar-drain.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";

const TODAY = 19980105;
const NOW = Date.parse("1998-01-05T09:00:00.000Z");
const SETTINGS = { id: 77, ftp: null, indoorFtp: null, updated: "1998-01-01T08:00:00.000+00:00" };
const STEPS = /^(?:Warmup\n)?- \d+m /mu;
const answers: readonly PlanCreationAnswerInput[] = [
  { kind: "goal", goal: { kind: "fitness" } },
  { kind: "plan-length", weeks: 4 },
  { kind: "schedule-mode", mode: "fixed" },
  {
    kind: "availability",
    mode: "fixed",
    weeklyHoursLimit: 6,
    longestWorkoutHours: 2,
    usableWeekdays: [1, 3, 6],
  },
  { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
  { kind: "commitments", commitments: { kind: "none" } },
  { kind: "baseline", baseline: "regular" },
  { kind: "success", success: { kind: "fitness-choice", choice: "climb-stronger" } },
  { kind: "restriction", restriction: { kind: "none" } },
];

interface HarnessOptions {
  readonly estimate?: number;
  readonly refreshFtp?: () => Promise<void>;
  readonly port?: (base: IcuSportSettingsPort) => IcuSportSettingsPort;
}

async function harness(options: HarnessOptions = {}) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  let sequence = 100;
  let nowMs = NOW;
  let connected = true;
  const identity = {
    deviceId: async () => "approve-ftp-test-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: nowMs, counter: ++sequence }),
  };
  const icu = createFakeIcuSportSettings(SETTINGS, () => nowMs);
  await landIcuRideSettings(store, SETTINGS);
  if (options.estimate !== undefined) await landIcuEstimate(store, 19980104, options.estimate);
  const calendar = createMemoryPlanCalendar();
  const writesAtFirstCreate: number[] = [];
  calendar.beforeWrite = () => {
    if (writesAtFirstCreate.length === 0) writesAtFirstCreate.push(icu.writes.length);
  };
  const dateKeyOfMs = (ms: number) =>
    Number(new Date(ms).toISOString().slice(0, 10).replaceAll("-", ""));
  const sync = async () => {
    await landIcuRideSettings(store, icu.settings);
    await checkFtp({
      store,
      icu: icu.port,
      tests: createStoredFtpTestResults(store),
      todayDateKey: () => TODAY,
      now: () => nowMs,
      dateKeyOfMs,
      newId: () => identity.newUlid(),
      athleteId: () => "i1998",
    });
  };
  let syncs = 0;
  let sent = 0;
  let approved = 0;
  const drain = createPlanCalendarDrain({
    store,
    calendar,
    identity,
    todayDateKey: () => TODAY,
    now: () => nowMs,
    calendarConnected: () => connected,
    logger: { warn: () => {} },
    ftp: { athleteId: () => "i1998" },
  });
  onTestFinished(async () => {
    await drain.idle();
    await store.close();
  });
  const host = createPlanCreationOperations({
    store,
    repository: createPlanCreationRepository(store),
    identity,
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    calendarConnected: () => connected,
    ftp: { athleteId: () => "i1998" },
    today: () => "1998-01-05",
    todayDateKey: () => TODAY,
    now: () => nowMs,
  });
  const operations = createPlanCalendarOperations({
    store,
    calendar,
    identity,
    applyChange: async () => {
      throw new Error("No Plan Changes in these tests");
    },
    todayDateKey: () => TODAY,
    now: () => nowMs,
    calendarConnected: () => connected,
    dateKeyOfMs,
    changed: async () => {
      await drain.kick();
      await drain.idle();
      sent += 1;
    },
    ftp: { icu: options.port?.(icu.port) ?? icu.port, athleteId: () => "i1998" },
    refreshFtp: async () => {
      syncs += 1;
      await (options.refreshFtp ?? sync)();
    },
  });
  const changes = createPlanChangeOperations({
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => TODAY,
    now: () => nowMs,
    calendarConnected: async () => false,
    ftp: createCyclingPlanFtpAdapter({
      readManual: async () => null,
      readIntervalsFtp: async () => null,
      readIntervalsEftp: async () => null,
      saveManual: async () => {},
      refreshIntervals: async () => {},
    }),
    logger: { warn: () => {} },
    eventSources: { read: async () => [] },
  });
  const change = async (planId: string, intent: PlanChangeIntent, expectedVersion: number) => {
    const preview = await changes["plan_change.preview"]({
      commandId: `change-${++sequence}`,
      planId,
      expectedVersion,
      intent,
    });
    if (preview.status !== "previewed") throw new Error(`Expected a preview: ${preview.status}`);
    return changes["plan_change.apply"]({
      commandId: `apply-${++sequence}`,
      planId,
      changeId: preview.change.changeId,
      expectedVersion,
      decision: "apply",
    });
  };
  const call = async (request: PlanCalendarRpcParams) =>
    PlanCalendarRpcResultSchema.parse(await operations["plan.calendar"](request));
  const draft = async (ftp: PlanCreationAnswerInput | null) => {
    const started = await host["plan_creation.start"]({ commandId: `start-${++sequence}` });
    if (started.status !== "started") throw new Error("Expected a creation");
    let card: PlanCreationCardModel = started.planCreation;
    for (const answer of ftp === null ? answers : [...answers, ftp]) {
      const result = await host["plan_creation.answer"]({
        commandId: `answer-${++sequence}`,
        creationId: card.creationId,
        expectedVersion: card.version,
        answer,
      });
      if (result.status !== "answered") throw new Error(`Rejected ${answer.kind}`);
      card = result.planCreation;
    }
    const preview = await host["plan_creation.preview"]({
      commandId: `preview-${++sequence}`,
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    if (preview.status !== "previewed") throw new Error("Expected a Draft");
    return preview.planCreation;
  };
  const activateDraft = async (card: PlanCreationCardModel) => {
    const active = (await host["plan.list"]({})).active;
    const activated = await host["plan_creation.activate"]({
      commandId: `activate-${++sequence}`,
      incumbent: active == null ? null : { planId: active.planId, version: active.version },
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    if (activated.planId === null) throw new Error("Expected an active Plan");
    return activated.planId;
  };
  const activate = async (ftp: PlanCreationAnswerInput) => activateDraft(await draft(ftp));
  const approve = async (planId: string, ftp?: "set" | "skip") => {
    const result = await call({
      action: "approve-weeks",
      planId,
      scope: { kind: "first-weeks" },
      ...(ftp === undefined ? {} : { ftp }),
    });
    if (result.status === "approved") approved += 1;
    return result;
  };
  const read = async () => {
    const result = await call({ action: "read", startDateKey: 19980105, endDateKey: 19980201 });
    if (result.status !== "calendar") throw new Error("Expected the calendar");
    return result;
  };
  const accepted = () =>
    store.all("SELECT watts, basis, previous_watts FROM ftp_accepted ORDER BY set_at_ms, id");
  const outcome = () =>
    store.all("SELECT plan_id, outcome, watts FROM plan_start_ftp ORDER BY plan_id");
  return {
    store,
    host,
    icu,
    calendar,
    drain,
    call,
    draft,
    activate,
    activateDraft,
    approve,
    change,
    read,
    accepted,
    outcome,
    sync,
    writesAtFirstCreate,
    syncs: () => syncs,
    setConnected: (value: boolean) => {
      connected = value;
    },
    setNow: (value: number) => {
      nowMs = value;
    },
    settled: async () => {
      await vi.waitFor(() => expect(sent).toBe(approved));
      await drain.idle();
    },
  };
}

const eftp: PlanCreationAnswerInput = { kind: "ftp", ftp: { kind: "eftp", watts: 276 } };
const typed: PlanCreationAnswerInput = { kind: "ftp", ftp: { kind: "typed", watts: 250 } };

type Harness = Awaited<ReturnType<typeof harness>>;

async function closePlan(test: Harness, planId: string): Promise<void> {
  const listed = await test.host["plan.list"]({});
  await test.host["plan.close"]({
    commandId: `close-${planId}`,
    planId,
    expectedVersion: listed.active?.version ?? 1,
  });
}

async function closedDetail(test: Harness, planId: string): Promise<string | undefined> {
  await closePlan(test, planId);
  const history = await test.host["plan.history"]({ planId });
  return history?.revision.snapshot.answeredSummaries.find((summary) => summary.answerKey === "ftp")
    ?.detail;
}

describe("the FTP chosen in Plan creation, at the first Approve", () => {
  it("writes the eFTP once with the full Ride record, records it, then sends with steps at once", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    expect((await test.read()).startFtp).toEqual({ kind: "sets", watts: 276 });

    const approved = await test.approve(planId);
    await test.settled();

    expect(approved).toMatchObject({
      status: "approved",
      startFtp: { kind: "sets", watts: 276 },
    });
    expect(test.icu.writes).toEqual([
      {
        settingsId: 77,
        watts: 276,
        body: {
          ...FAKE_SETTINGS_EXTRA,
          athlete_id: "i1998",
          types: ["Ride", "VirtualRide", "GravelRide"],
          ftp: 276,
          indoor_ftp: null,
          updated: SETTINGS.updated,
        },
      },
    ]);
    expect(await test.accepted()).toEqual([
      { watts: 276, basis: "plan-estimate", previous_watts: null },
    ]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "written", watts: 276 }]);
    expect(test.syncs()).toBe(0);
    expect(test.writesAtFirstCreate).toEqual([1]);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
    const ftp = await test.call({ action: "ftp" });
    expect(ftp).toMatchObject({
      status: "ftp",
      current: { watts: 276, source: "plan-estimate" },
    });
    expect((await test.read()).startFtp).toBeNull();
  });

  it("writes a typed FTP the same way and labels it as typed", async () => {
    const test = await harness();
    const planId = await test.activate(typed);

    await test.approve(planId);
    await test.settled();

    expect(test.icu.writes.map((write) => write.watts)).toEqual([250]);
    expect(await test.accepted()).toEqual([
      { watts: 250, basis: "plan-typed", previous_watts: null },
    ]);
    expect(test.writesAtFirstCreate).toEqual([1]);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
    expect(await test.call({ action: "ftp" })).toMatchObject({
      current: { watts: 250, source: "plan-typed" },
    });
  });

  it("uses an FTP that appeared in intervals.icu, writes nothing and still sends with steps", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.settings = {
      ...test.icu.settings,
      ftp: 281,
      updated: "1998-01-05T07:00:00.000+00:00",
    };

    expect(await test.call({ action: "read-start-ftp", planId })).toEqual({
      status: "start-ftp",
      startFtp: { kind: "icu-has", watts: 281, chosenWatts: 276 },
    });
    const approved = await test.approve(planId);
    await test.settled();

    expect(approved).toMatchObject({
      status: "approved",
      startFtp: { kind: "icu-has", watts: 281, chosenWatts: 276 },
    });
    expect(test.icu.writes).toEqual([]);
    expect(await test.accepted()).toEqual([]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "icu-has", watts: 281 }]);
    expect(test.syncs()).toBe(1);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
    expect(await test.call({ action: "ftp" })).toMatchObject({
      current: { watts: 281, source: "intervals" },
    });
  });

  it("sends nothing until the FTP is set or dropped, and Retry then sends", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.failWrites = 1;

    const failed = await test.approve(planId);
    await test.drain.kick();
    await test.settled();

    expect(failed).toEqual({ status: "ftp-not-set", cause: "no-answer" });
    expect(test.icu.writes).toEqual([]);
    expect(test.calendar.creates).toEqual([]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "attempted", watts: 276 }]);
    const waiting = await test.read();
    expect(waiting.startFtp).toEqual({ kind: "sets", watts: 276 });
    expect(waiting.plan?.weeks[0]?.status).toEqual({ kind: "waiting-for-first-approve" });

    const retried = await test.approve(planId);
    await test.settled();

    expect(retried).toMatchObject({ status: "approved" });
    expect(test.icu.writes.map((write) => write.watts)).toEqual([276]);
    expect(test.writesAtFirstCreate).toEqual([1]);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
  });

  it.each([
    ["NotFound", "no-ride"],
    ["Unauthorized", "signed-out"],
    ["Network", "no-answer"],
  ] as const)("says why the reread failed when intervals.icu answers %s", async (kind, cause) => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.failReads = 1;
    test.icu.failureKind = kind;

    expect(await test.approve(planId)).toEqual({ status: "ftp-not-set", cause });
    expect(test.icu.writes).toEqual([]);
    expect(test.calendar.creates).toEqual([]);
  });

  it("asks to connect before setting the FTP when intervals.icu is not connected", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.setConnected(false);

    expect(await test.approve(planId)).toEqual({ status: "ftp-not-set", cause: "signed-out" });
    expect(test.icu.reads).toBe(0);
  });

  it("sends with targets by feel when the athlete drops the chosen FTP, writing nothing", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.failWrites = 1;
    expect(await test.approve(planId)).toMatchObject({ status: "ftp-not-set" });

    const approved = await test.approve(planId, "skip");
    await test.settled();

    expect(approved).toEqual({ status: "approved", weeks: [1, 2] });
    expect(test.icu.writes).toEqual([]);
    expect(await test.accepted()).toEqual([]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "by-feel", watts: null }]);
    expect(test.syncs()).toBe(0);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toBeNull();
    const read = await test.read();
    expect(read.startFtp).toBeNull();
    expect(read.ftp).toBeNull();
  });

  it("keeps the chosen FTP through a Plan Change made before the first Approve", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);

    expect(await test.change(planId, { kind: "hard-weekday", day: 1 }, 1)).toMatchObject({
      status: "applied",
    });
    expect(
      await test.store.get("SELECT current_revision_number FROM planning_plan WHERE plan_id=?", [
        planId,
      ]),
    ).toEqual({ current_revision_number: 2 });

    expect((await test.read()).startFtp).toEqual({ kind: "sets", watts: 276 });
    expect(await test.approve(planId)).toMatchObject({ status: "approved" });
    await test.settled();
    expect(test.icu.writes.map((write) => write.watts)).toEqual([276]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "written", watts: 276 }]);
  });

  it("writes nothing for a discarded Draft", async () => {
    const test = await harness({ estimate: 276 });
    const card = await test.draft(eftp);

    await test.host["plan_creation.discard"]({
      commandId: "discard",
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    await test.drain.kick();
    await test.settled();

    expect(test.icu.reads).toBe(0);
    expect(test.icu.writes).toEqual([]);
    expect(await test.accepted()).toEqual([]);
  });

  it("finishes after a crash between the write and the Approve, without writing twice", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    await test.store.run(`CREATE TEMP TRIGGER crash_at_approve BEFORE INSERT ON plan_week_delivery
BEGIN SELECT RAISE(ABORT, 'Synthetic crash'); END`);

    await expect(test.approve(planId)).rejects.toThrow(/Synthetic crash/u);
    expect(test.icu.writes.map((write) => write.watts)).toEqual([276]);
    expect(await test.accepted()).toEqual([
      { watts: 276, basis: "plan-estimate", previous_watts: null },
    ]);
    const waiting = await test.read();
    expect(waiting.plan?.weeks[0]?.status).toEqual({ kind: "waiting-for-first-approve" });
    await test.store.run("DROP TRIGGER crash_at_approve");
    const sets = { kind: "sets", watts: 276 } as const;
    expect(waiting.startFtp).toEqual(sets);
    expect(await test.call({ action: "read-start-ftp", planId })).toEqual({
      status: "start-ftp",
      startFtp: sets,
    });

    const replayed = await test.approve(planId);
    await test.settled();

    expect(replayed).toMatchObject({ status: "approved", startFtp: sets });
    expect(test.icu.writes).toHaveLength(1);
    expect(await test.accepted()).toEqual([
      { watts: 276, basis: "plan-estimate", previous_watts: null },
    ]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "written", watts: 276 }]);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
  });

  it("writes nothing to intervals.icu when it cannot first record that it is setting the FTP", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    await test.store.run(`CREATE TEMP TRIGGER crash_at_attempt BEFORE INSERT ON plan_start_ftp
BEGIN SELECT RAISE(ABORT, 'Synthetic crash'); END`);

    await expect(test.approve(planId)).rejects.toThrow(/Synthetic crash/u);
    await test.drain.kick();
    await test.drain.idle();

    expect(test.icu.writes).toEqual([]);
    expect(await test.accepted()).toEqual([]);
    expect(test.calendar.creates).toEqual([]);
    expect((await test.read()).startFtp).toEqual({ kind: "sets", watts: 276 });
  });

  it("counts its own write as set after a crash before the write was recorded", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    await test.store.run(`CREATE TEMP TRIGGER crash_at_accept BEFORE INSERT ON ftp_accepted
BEGIN SELECT RAISE(ABORT, 'Synthetic crash'); END`);

    await expect(test.approve(planId)).rejects.toThrow(/Synthetic crash/u);
    await test.store.run("DROP TRIGGER crash_at_accept");
    expect(test.calendar.creates).toEqual([]);
    await test.sync();

    const replayed = await test.approve(planId);
    await test.settled();

    expect(replayed).toMatchObject({ status: "approved", startFtp: { kind: "sets", watts: 276 } });
    expect(test.icu.writes).toHaveLength(1);
    expect(await test.accepted()).toEqual([
      { watts: 276, basis: "plan-estimate", previous_watts: null },
    ]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "written", watts: 276 }]);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
    expect(await closedDetail(test, planId)).toBe(
      "276 W, set in intervals.icu when you approved your Plan",
    );
  });

  it("counts its own write as set when its answer and the reread were both lost, then Retry finds it", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.loseWriteAnswers = 1;
    test.icu.onRead = (count) => {
      if (count === 2) test.icu.failReads = 1;
    };

    expect(await test.approve(planId)).toEqual({ status: "ftp-not-set", cause: "no-answer" });
    test.icu.onRead = null;
    expect(test.calendar.creates).toEqual([]);

    const retried = await test.approve(planId);
    await test.settled();

    expect(retried).toMatchObject({ status: "approved", startFtp: { kind: "sets", watts: 276 } });
    expect(test.icu.writes).toHaveLength(1);
    expect(await test.accepted()).toEqual([
      { watts: 276, basis: "plan-estimate", previous_watts: null },
    ]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "written", watts: 276 }]);
    expect(test.writesAtFirstCreate).toEqual([1]);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
    expect(await test.call({ action: "ftp" })).toMatchObject({
      current: { watts: 276, source: "plan-estimate" },
    });
  });

  it("accepts a write whose answer was lost once the reread shows the chosen FTP", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.loseWriteAnswers = 1;

    expect(await test.approve(planId)).toMatchObject({ status: "approved" });
    expect(test.icu.writes).toHaveLength(1);
    expect(await test.accepted()).toHaveLength(1);
  });

  it("refuses a second Approve without touching intervals.icu", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    await test.approve(planId);
    const reads = test.icu.reads;

    expect(await test.approve(planId)).toEqual({ status: "refused", reason: "already-approved" });
    expect(test.icu.reads).toBe(reads);
    expect(test.icu.writes).toHaveLength(1);
  });

  it("writes nothing and keeps 5a's label when intervals.icu already has the chosen number", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.settings = {
      ...test.icu.settings,
      ftp: 276,
      updated: "1998-01-05T07:00:00.000+00:00",
    };
    const same = { kind: "icu-has", watts: 276, chosenWatts: 276 } as const;

    expect(await test.call({ action: "read-start-ftp", planId })).toEqual({
      status: "start-ftp",
      startFtp: same,
    });
    const approved = await test.approve(planId);
    await test.settled();

    expect(approved).toMatchObject({ status: "approved", startFtp: same });
    expect(test.icu.writes).toEqual([]);
    expect(await test.accepted()).toEqual([]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "icu-has", watts: 276 }]);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
    expect(await test.call({ action: "ftp" })).toMatchObject({
      current: { watts: 276, source: "intervals" },
    });
  });

  it("sends at once after the write, without waiting for a sync", async () => {
    const test = await harness({
      estimate: 276,
      refreshFtp: () => new Promise<void>(() => undefined),
    });
    const planId = await test.activate(eftp);

    expect(await test.approve(planId)).toMatchObject({ status: "approved" });
    await test.settled();

    expect(test.syncs()).toBe(0);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
  });

  it("approves on intervals.icu's synced FTP when the reread at Approve fails", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.settings = {
      ...test.icu.settings,
      ftp: 281,
      updated: "1998-01-05T07:00:00.000+00:00",
    };
    await test.sync();
    test.icu.failReads = 1;

    const approved = await test.approve(planId);
    await test.settled();

    expect(approved).toMatchObject({
      status: "approved",
      startFtp: { kind: "icu-has", watts: 281, chosenWatts: 276 },
    });
    expect(test.icu.writes).toEqual([]);
    expect(await test.accepted()).toEqual([]);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "icu-has", watts: 281 }]);
    expect(test.syncs()).toBe(0);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
    expect(await closedDetail(test, planId)).toBe("281 W from intervals.icu");
  });

  it("approves on intervals.icu's synced FTP without asking to connect", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.settings = {
      ...test.icu.settings,
      ftp: 281,
      updated: "1998-01-05T07:00:00.000+00:00",
    };
    await test.sync();
    test.setConnected(false);
    const reads = test.icu.reads;

    expect(await test.approve(planId)).toMatchObject({
      status: "approved",
      startFtp: { kind: "icu-has", watts: 281, chosenWatts: 276 },
    });
    expect(test.icu.reads).toBe(reads);
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "icu-has", watts: 281 }]);
  });

  it("records intervals.icu's FTP, not by feel, when it synced before Send with targets by feel", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.failReads = 1;
    expect(await test.approve(planId)).toEqual({ status: "ftp-not-set", cause: "no-answer" });
    test.icu.settings = {
      ...test.icu.settings,
      ftp: 281,
      updated: "1998-01-05T07:00:00.000+00:00",
    };
    await test.sync();

    expect(await test.approve(planId, "skip")).toMatchObject({ status: "approved" });
    await test.settled();

    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "icu-has", watts: 281 }]);
    expect(test.calendar.creates.length).toBeGreaterThan(0);
    for (const create of test.calendar.creates) expect(create.description).toMatch(STEPS);
  });

  it("keeps the record of the FTP it set when the Plan ends during the write", async () => {
    let ending: (() => Promise<void>) | null = null;
    const test = await harness({
      estimate: 276,
      port: (base) => ({
        readRide: () => base.readRide(),
        writeRideFtp: async (input) => {
          await ending?.();
          return base.writeRideFtp(input);
        },
      }),
    });
    const planId = await test.activate(eftp);
    ending = () => closePlan(test, planId);

    expect(await test.approve(planId)).toEqual({ status: "refused", reason: "no-active-plan" });
    await test.sync();

    expect(test.icu.writes.map((write) => write.watts)).toEqual([276]);
    expect(await test.accepted()).toEqual([
      { watts: 276, basis: "plan-estimate", previous_watts: null },
    ]);
    expect(await test.call({ action: "ftp" })).toMatchObject({
      current: { watts: 276, source: "plan-estimate" },
    });
    expect(await test.outcome()).toEqual([{ plan_id: planId, outcome: "written", watts: 276 }]);
    const history = await test.host["plan.history"]({ planId });
    expect(
      history?.revision.snapshot.answeredSummaries.find((summary) => summary.answerKey === "ftp")
        ?.detail,
    ).toBe("276 W, set in intervals.icu when you approved your Plan");
  });

  it("keeps a Plan activated during another Plan's write from taking that write as its own", async () => {
    let replacing: (() => Promise<void>) | null = null;
    const test = await harness({
      estimate: 276,
      port: (base) => ({
        readRide: () => base.readRide(),
        writeRideFtp: async (input) => {
          await replacing?.();
          return base.writeRideFtp(input);
        },
      }),
    });
    const oldPlanId = await test.activate(eftp);
    const card = await test.draft(eftp);
    let newPlanId = "";
    replacing = async () => {
      replacing = null;
      newPlanId = await test.activateDraft(card);
    };

    expect(await test.approve(oldPlanId)).toEqual({ status: "refused", reason: "no-active-plan" });
    const same = { kind: "icu-has", watts: 276, chosenWatts: 276 } as const;
    expect(await test.call({ action: "read-start-ftp", planId: newPlanId })).toEqual({
      status: "start-ftp",
      startFtp: same,
    });
    const approved = await test.approve(newPlanId);
    await test.settled();

    expect(approved).toMatchObject({ status: "approved", startFtp: same });
    expect(test.icu.writes.map((write) => write.watts)).toEqual([276]);
    expect(await test.accepted()).toEqual([
      { watts: 276, basis: "plan-estimate", previous_watts: null },
    ]);
    expect(await test.outcome()).toEqual([
      { plan_id: oldPlanId, outcome: "written", watts: 276 },
      { plan_id: newPlanId, outcome: "icu-has", watts: 276 },
    ]);
  });

  it("has no FTP block when the Plan was built by feel", async () => {
    const test = await harness();
    const planId = await test.activate({ kind: "ftp", ftp: { kind: "by-feel" } });

    expect((await test.read()).startFtp).toBeNull();
    expect(await test.approve(planId)).toEqual({ status: "approved", weeks: [1, 2] });
    expect(test.icu.reads).toBe(0);
    expect(await test.outcome()).toEqual([]);
  });
});

describe("Plan details of a closed Plan read the first Approve's FTP outcome", () => {
  it("says the FTP was set at Approve", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    await test.approve(planId);
    await test.settled();

    expect(await closedDetail(test, planId)).toBe(
      "276 W, set in intervals.icu when you approved your Plan",
    );
  });

  it("says the Plan went by feel after Send with targets by feel", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    await test.approve(planId, "skip");
    await test.settled();

    expect(await closedDetail(test, planId)).toBe("None for now, targets by feel");
  });

  it("says intervals.icu's FTP was used when one appeared", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);
    test.icu.settings = { ...test.icu.settings, ftp: 281 };
    await test.approve(planId);
    await test.settled();

    expect(await closedDetail(test, planId)).toBe("281 W from intervals.icu");
  });

  it("says nothing was set when the Plan ended before its first Approve", async () => {
    const test = await harness({ estimate: 276 });
    const planId = await test.activate(eftp);

    expect(await closedDetail(test, planId)).toBe(
      "276 W, not set: the Plan ended before you approved it",
    );
    expect(test.icu.writes).toEqual([]);
  });
});
