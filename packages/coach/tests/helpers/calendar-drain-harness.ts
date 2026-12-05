import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import { createHash } from "node:crypto";
import { expect, onTestFinished, vi } from "vitest";
import { PlanCreationDraftSchema, type PlanCreationAnswerInput } from "@enduragent/coach-contract";
import { planMirrorExternalId } from "@enduragent/engine";
import { trainingWeek } from "@enduragent/engine/calendar";
import {
  addCivilDays,
  createPlanCreationRepository,
  createPlanChangeRepository,
  createPlanReconciliationRepository,
  createPlanRepository,
} from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import { landIcuRideSettings } from "../../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { createMemoryPlanCalendar } from "../../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { createPlanCalendarDrain } from "../../src/plan-calendar-drain.js";
import { createPlanChangeOperations } from "../../src/plan-change-operations.js";
import { createPlanCalendarOperations } from "../../src/plan-calendar-operations.js";
import { createPlanCreationOperations } from "../../src/plan-creation-operations.js";
import type { Later } from "./manual-timers.js";

export async function harness(later?: Later) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  let sequence = 100;
  let today = 19980902;
  let connected = true;
  let nowMs = 904_694_400_000;
  const calendar = createMemoryPlanCalendar();
  const logger = { warn: vi.fn() };
  let ftpReadsFail = false;
  const failing = (sql: string) => ftpReadsFail && sql.includes("ftp_accepted");
  const ftpReading: typeof store = new Proxy(store, {
    get(target, key) {
      if (key === "all") {
        return (sql: string, params?: Parameters<typeof target.all>[1]) =>
          failing(sql) ? Promise.reject(new Error("disk I/O error")) : target.all(sql, params);
      }
      if (key === "get") {
        return (sql: string, params?: Parameters<typeof target.get>[1]) =>
          failing(sql) ? Promise.reject(new Error("disk I/O error")) : target.get(sql, params);
      }
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const identity = {
    deviceId: async () => "calendar-drain-test-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: 904_694_400_000, counter: sequence }),
  };
  const dependencies = {
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => today,
    now: () => nowMs,
    calendarConnected: () => connected,
  };
  const creation = createPlanCreationOperations({
    ...dependencies,
    repository: createPlanCreationRepository(store),
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    today: () => String(today).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"),
  });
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
    ...dependencies,
    calendarConnected: async () => connected,
  });
  const drain = createPlanCalendarDrain({
    ...dependencies,
    store: ftpReading,
    calendar,
    logger,
    ftp: { athleteId: () => "i1998" },
    ...(later === undefined ? {} : { later }),
  });
  onTestFinished(async () => {
    await drain.close();
    await store.close();
  });
  const reconciliation = createPlanReconciliationRepository(store);
  const plans = createPlanRepository(store);
  const changed = vi.fn(async (): Promise<void> => undefined);
  const calendarOperations = createPlanCalendarOperations({
    store: ftpReading,
    calendar,
    identity,
    changes,
    todayDateKey: () => today,
    now: () => nowMs,
    calendarConnected: () => connected,
    dateKeyOfMs: (ms) => Number(new Date(ms).toISOString().slice(0, 10).replaceAll("-", "")),
    changed,
    drainIdle: () => drain.idle(),
  });
  const approve = (planId: string, week?: number) =>
    calendarOperations["plan.calendar"]({
      action: "approve-weeks",
      planId,
      scope: week === undefined ? { kind: "first-weeks" } : { kind: "week", week },
    });
  const legacyPlans = createLegacyPlanRepository(store);
  const expectedOnIcu = async (planId: string, weeks: readonly number[]) => {
    const plan = await legacyPlans.read(planId);
    if (plan === undefined) throw new Error("Expected Plan");
    const ranges = weeks.map((week) => trainingWeek(plan, week));
    return (await plans.readWorkouts(planId))
      .filter(
        (workout) =>
          workout.origin === "coach" &&
          workout.dateKey >= today &&
          ranges.some(
            (range) => workout.dateKey >= range.startDateKey && workout.dateKey <= range.endDateKey,
          ),
      )
      .map((workout) => planMirrorExternalId(planId, workout.id))
      .sort();
  };
  const onIcu = (planId: string) =>
    calendar.events
      .filter((event) => event.externalId?.includes(planId) === true)
      .map((event) => event.externalId)
      .sort();
  const activate = async (mode: "fixed" | "flexible" = "fixed") => {
    const start = await creation["plan_creation.start"]({ commandId: `start-${++sequence}` });
    if (start.status !== "started") throw new Error("Expected creation");
    let card = start.planCreation;
    const answers: PlanCreationAnswerInput[] = [
      { kind: "goal", goal: { kind: "fitness" } },
      { kind: "plan-length", weeks: 4 },
      { kind: "schedule-mode", mode },
      mode === "fixed"
        ? {
            kind: "availability",
            mode,
            weeklyHoursLimit: 8,
            longestWorkoutHours: 3,
            usableWeekdays: [1, 3, 5, 6],
          }
        : { kind: "availability", mode, weeklyHoursLimit: 8, longestWorkoutHours: 3 },
      { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
      { kind: "commitments", commitments: { kind: "none" } },
      { kind: "baseline", baseline: "regular" },
      { kind: "success", success: { kind: "fitness-choice", choice: "climb-stronger" } },
      { kind: "restriction", restriction: { kind: "none" } },
    ];
    for (const answer of answers) {
      const result = await creation["plan_creation.answer"]({
        commandId: `answer-${++sequence}`,
        creationId: card.creationId,
        expectedVersion: card.version,
        answer,
      });
      if (result.status !== "answered") throw new Error("Expected answer");
      card = result.planCreation;
    }
    const preview = await creation["plan_creation.preview"]({
      commandId: `preview-${++sequence}`,
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    if (preview.status !== "previewed" || preview.planCreation.draft === null)
      throw new Error("Expected Draft");
    const { active } = await creation["plan.list"]({});
    const result = await creation["plan_creation.activate"]({
      commandId: `activate-${++sequence}`,
      incumbent: active === null ? null : { planId: active.planId, version: active.version },
      creationId: card.creationId,
      expectedVersion: preview.planCreation.version,
    });
    return { ...result, draft: preview.planCreation.draft };
  };
  const previewWorkoutChange = async (
    planId: string,
    workoutId: string,
    patch: { date?: string; name?: string },
  ) => {
    const plan = (await plans.listPlans()).find((row) => row.planId === planId);
    if (plan === undefined) throw new Error("Expected Plan");
    const workout = (await plans.readWorkouts(planId)).find((row) => row.id === workoutId);
    if (workout === undefined) throw new Error("Expected Workout");
    const structure: unknown = JSON.parse(workout.structureJson);
    if (
      structure === null ||
      typeof structure !== "object" ||
      !("id" in structure) ||
      typeof structure.id !== "string"
    )
      throw new Error("Expected Draft Workout id");
    const draftWorkoutId = structure.id;
    const repository = createPlanChangeRepository(store, {
      newId: () => identity.newUlid(),
      sha256: (text) => createHash("sha256").update(text).digest("hex"),
    });
    const preview = await repository.preview({
      command: {
        commandId: `workout-preview-${++sequence}`,
        requestDigest: "a".repeat(64),
        nowMs: 904_694_400_000,
        deviceId: "calendar-drain-test-device",
        hlcPhysicalMs: 904_694_400_000,
        hlcCounter: sequence,
      },
      planId,
      expectedVersion: plan.version,
      nowMs: 904_694_400_000,
      changeId: identity.newUlid(),
      build({ snapshotJson }) {
        const snapshot = PlanCreationDraftSchema.parse(JSON.parse(snapshotJson));
        const before = snapshot.weeks
          .flatMap((week) => week.workouts)
          .find((row) => row.id === draftWorkoutId);
        if (before === undefined) throw new Error("Expected Workout");
        const after = { ...before, ...patch };
        const weeks = snapshot.weeks.map((week) => ({
          number: week.number,
          minutes: week.workouts.reduce((sum, row) => sum + row.minutes, 0),
        }));
        const totals = { plan: weeks.reduce((sum, week) => sum + week.minutes, 0), weeks };
        for (const week of snapshot.weeks) {
          week.workouts = week.workouts.map((row) => (row.id === draftWorkoutId ? after : row));
        }
        const intent: Record<string, string | null> =
          patch.date === undefined
            ? { kind: "rename", name: after.name }
            : { kind: "move", date: after.date };
        return {
          afterSnapshotJson: JSON.stringify(snapshot),
          envelope: {
            title: "Update Workout",
            intent,
            diff: [{ workoutId: draftWorkoutId, before, after }],
            totals: { before: totals, after: totals },
            supersedes: null,
            premises: [],
            confidence: "Confirmed update",
          },
        };
      },
    });
    if (preview.status !== "previewed") throw new Error("Expected Change");
    return async () => {
      expect(
        await changes["plan_change.apply"]({
          commandId: `workout-apply-${++sequence}`,
          planId,
          changeId: preview.change.changeId,
          expectedVersion: plan.version,
          decision: "apply",
        }),
      ).toMatchObject({ status: "applied" });
    };
  };
  return {
    store,
    creation,
    changes,
    drain,
    calendar,
    logger,
    identity,
    reconciliation,
    plans,
    legacyPlans,
    calendarOperations,
    changed,
    approve,
    expectedOnIcu,
    onIcu,
    activate,
    previewWorkoutChange,
    setFtp: (ftp: number | null, updated: string) =>
      landIcuRideSettings(store, { id: 77, ftp, indoorFtp: null, updated }),
    failFtpReads: (fail: boolean) => {
      ftpReadsFail = fail;
    },
    today: () => today,
    advanceDay: () => {
      today = addCivilDays(today, 1);
    },
    advanceMs: (ms: number) => {
      nowMs += ms;
    },
    now: () => nowMs,
    disconnect: () => {
      connected = false;
    },
    connect: () => {
      connected = true;
    },
  };
}

export async function choose(
  test: Awaited<ReturnType<typeof harness>>,
  action: "keep-change" | "put-back",
  card: { readonly planId: string; readonly planWorkoutId: string },
  basis?: string,
) {
  const seen =
    basis ??
    (await (async () => {
      const detail = await test.calendarOperations["plan.calendar"]({
        action: "change-detail",
        ...card,
      });
      return detail.status === "change-detail" ? detail.basis : "absent";
    })());
  return test.calendarOperations["plan.calendar"]({ action, ...card, basis: seen });
}
