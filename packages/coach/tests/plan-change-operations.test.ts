import { createHash } from "node:crypto";
import type { z } from "zod";
import { createCyclingPlanFtpAdapter, workoutContent } from "@enduragent/sport-cycling";
import type { IntentTranslationPort } from "@enduragent/engine";
import type { PlanFtpSourceValue } from "@enduragent/engine/sport";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  PlanCreationDraftSchema,
  shownWorkoutGuidance,
  PlanChangePendingCheckSchema,
  type PlanCreationAnswerInput,
  type PlanChangeIntent,
  type PlanChangeEventSource,
  type PlanChangePendingCheck,
  type PlanChangePreviewResult,
  type PlanChangeCheckProgress,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  createPlanCreationRepository,
  createPlanningPendingCheckRepository,
  createPlanWorkoutMatchRepository,
  createPlanWorkoutNoteRepository,
} from "@enduragent/kernel/planning";
import { dumpStore, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { seedPastFtpChange } from "../../../apps/desktop/tests/helpers/past-ftp-change.js";
import { recordSuccessfulIntervalsSync } from "../../../apps/desktop/tests/helpers/intervals-sync.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import {
  createPlanChangeOperations,
  projectPendingChangeCheck,
} from "../src/plan-change-operations.js";

async function activatedPlan(
  todayDateKey = () => 19980902,
  initialSync: { connected: boolean; lastSuccessfulSyncAtMs: number | null } = {
    connected: false,
    lastSuccessfulSyncAtMs: null,
  },
  eventDate: string | null = null,
  mode: "fixed" | "flexible" = "fixed",
  translator?: IntentTranslationPort,
  commitmentText?: string,
) {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  let sequence = 100;
  let nowMs = 904_694_400_000;
  let connected = initialSync.connected;
  const calendarConnected = vi.fn(async () => connected);
  const recordSync = (atMs: number) => recordSuccessfulIntervalsSync(store, atMs);
  const landRide = async (startMs: number) => {
    await store.run(
      `INSERT INTO source_artifact (artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s)
      VALUES (?, 'intervals-icu', 'activities', ?, 'snapshot', ?, 'synthetic/ride.json.gz', ?)`,
      [`ride-${++sequence}`, `i${sequence}`, "a".repeat(64), Math.floor(startMs / 1000)],
    );
  };
  if (initialSync.lastSuccessfulSyncAtMs !== null)
    await recordSync(initialSync.lastSuccessfulSyncAtMs);
  const identity = {
    deviceId: async () => "plan-change-test-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: 904_694_400_000, counter: sequence }),
  };
  const dependencies = {
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey,
    now: () => nowMs,
    calendarConnected,
  };
  let candidates: PlanChangeEventSource[] = [];
  const eventSources = { read: vi.fn(async () => structuredClone(candidates)) };
  const creation = createPlanCreationOperations({
    ...dependencies,
    repository: createPlanCreationRepository(store),
    calendarConnected: () => connected,
    eventCandidates: { read: async () => [] },
    eventSources,
    today: () => "1998-09-02",
    translator: {
      async translateIntent(text, schema, context) {
        const value =
          context.field === "event"
            ? { name: "Autumn ride", date: eventDate }
            : text === "Thu unavailable"
              ? [{ kind: "weekday-unavailable", day: 4 }]
              : [{ kind: "time-off", start: "1998-09-03", end: "1998-09-04" }];
        return schema.parse({
          outcome: "understood",
          title: "Did I read this right?",
          body: "Confirm the answer.",
          value,
        });
      },
    },
  });
  let manual: PlanFtpSourceValue | null = null;
  let intervalsFtp: PlanFtpSourceValue | null = null;
  let intervalsEftp: PlanFtpSourceValue | null = null;
  const saveManual = vi.fn(async (watts: number) => {
    manual = { watts, refreshedAtMs: nowMs };
  });
  const ftp = createCyclingPlanFtpAdapter({
    readManual: async () => manual,
    readIntervalsFtp: async () => intervalsFtp,
    readIntervalsEftp: async () => intervalsEftp,
    saveManual,
    refreshIntervals: async () => {},
  });
  const logger = { warn: vi.fn() };
  const changes = createPlanChangeOperations({
    ...dependencies,
    ftp,
    logger,
    eventSources,
    ...(translator === undefined ? {} : { translator }),
  });
  const start = await creation["plan_creation.start"]({ commandId: "start" });
  if (start.status !== "started") throw new Error("Expected creation");
  let card = start.planCreation;
  const answers: PlanCreationAnswerInput[] = [
    ...(eventDate === null
      ? ([
          { kind: "goal", goal: { kind: "fitness" } },
          { kind: "plan-length", weeks: 4 },
        ] satisfies PlanCreationAnswerInput[])
      : ([
          { kind: "goal", goal: { kind: "event-manual", name: "Autumn ride", date: eventDate } },
        ] satisfies PlanCreationAnswerInput[])),
    { kind: "schedule-mode", mode },
    mode === "fixed"
      ? {
          kind: "availability",
          mode,
          weeklyHoursLimit: 8,
          longestWorkoutHours: 3,
          usableWeekdays: [6, 2, 4],
        }
      : { kind: "availability", mode, weeklyHoursLimit: 8, longestWorkoutHours: 3 },
    { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
    {
      kind: "commitments",
      commitments:
        commitmentText === undefined
          ? { kind: "none" }
          : { kind: "interpreted", text: commitmentText },
    },
    { kind: "baseline", baseline: "regular" },
    {
      kind: "success",
      success:
        eventDate === null
          ? { kind: "fitness-choice", choice: "climb-stronger" }
          : { kind: "event-finish", choice: "finish-fast" },
    },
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
    if (card.pendingCheck !== null) {
      const confirmed = await creation["plan_creation.answer"]({
        commandId: `confirm-${++sequence}`,
        creationId: card.creationId,
        expectedVersion: card.version,
        answer: { kind: "check-action", checkId: card.pendingCheck.checkId, action: "confirm" },
      });
      if (confirmed.status !== "answered") throw new Error("Expected confirmed answer");
      card = confirmed.planCreation;
    }
  }
  const draftResult = await creation["plan_creation.preview"]({
    commandId: "draft",
    creationId: card.creationId,
    expectedVersion: card.version,
  });
  if (draftResult.status !== "previewed" || draftResult.planCreation.draft === null)
    throw new Error("Expected Draft");
  const activated = await creation["plan_creation.activate"]({
    commandId: "activate",
    incumbent: null,
    creationId: card.creationId,
    expectedVersion: draftResult.planCreation.version,
  });
  expect(activated.planId).toBeTruthy();
  const listed = await creation["plan.list"]({});
  if (listed.active === null) throw new Error("Expected active Plan summary");
  const planId = listed.active.planId;
  const preview = async (
    intent: PlanChangeIntent = { kind: "longest-workout", minutes: 30 },
    commandId = "change-preview",
    expectedVersion = 1,
  ) => {
    const result = await changes["plan_change.preview"]({
      commandId,
      planId,
      expectedVersion,
      intent,
    });
    if (result.status !== "previewed")
      throw new Error(`Expected Change preview: ${JSON.stringify(result)}`);
    return result;
  };
  const workouts = () =>
    store.all("SELECT * FROM plan_workout WHERE plan_id = ? ORDER BY id", [planId]);
  return {
    async activateNext() {
      const started = await creation["plan_creation.start"]({
        commandId: `next-start-${++sequence}`,
      });
      if (started.status !== "started") throw new Error("Expected next creation");
      let next = started.planCreation;
      for (const answer of answers) {
        const result = await creation["plan_creation.answer"]({
          commandId: `next-answer-${++sequence}`,
          creationId: next.creationId,
          expectedVersion: next.version,
          answer,
        });
        if (result.status !== "answered") throw new Error("Expected next answer");
        next = result.planCreation;
        if (next.pendingCheck !== null) {
          const confirmed = await creation["plan_creation.answer"]({
            commandId: `next-confirm-${++sequence}`,
            creationId: next.creationId,
            expectedVersion: next.version,
            answer: { kind: "check-action", checkId: next.pendingCheck.checkId, action: "confirm" },
          });
          if (confirmed.status !== "answered") throw new Error("Expected confirmed answer");
          next = confirmed.planCreation;
        }
      }
      const preview = await creation["plan_creation.preview"]({
        commandId: `next-preview-${++sequence}`,
        creationId: next.creationId,
        expectedVersion: next.version,
      });
      if (preview.status !== "previewed") throw new Error("Expected next Draft");
      const result = await creation["plan_creation.activate"]({
        commandId: `next-activate-${++sequence}`,
        creationId: next.creationId,
        expectedVersion: preview.planCreation.version,
        incumbent: { planId, version: 2 },
      });
      return result.planId;
    },
    store,
    dependencies,
    ftp,
    saveManual,
    logger,
    eventSources,
    setEventSources: (sources: PlanChangeEventSource[]) => {
      candidates = structuredClone(sources);
    },
    setFtpSources: (sources: {
      manual?: PlanFtpSourceValue | null;
      intervalsFtp?: PlanFtpSourceValue | null;
      intervalsEftp?: PlanFtpSourceValue | null;
    }) => {
      if (sources.manual !== undefined) manual = sources.manual;
      if (sources.intervalsFtp !== undefined) intervalsFtp = sources.intervalsFtp;
      if (sources.intervalsEftp !== undefined) intervalsEftp = sources.intervalsEftp;
    },
    setNow: (value: number) => {
      nowMs = value;
    },
    setConnected: (value: boolean) => {
      connected = value;
    },
    recordSync,
    landRide,
    calendarConnected,
    creation,
    changes,
    planId,
    preview,
    pastFtp: async (watts: number, expectedVersion = 1, pending = false) =>
      (
        await seedPastFtpChange(store, {
          planId,
          expectedVersion,
          watts,
          todayDateKey: todayDateKey(),
          nowMs,
          newId: identity.newUlid,
          pending,
        })
      ).changeId,
    workouts,
    draft: draftResult.planCreation.draft,
  };
}

async function matchWorkout(
  test: Awaited<ReturnType<typeof activatedPlan>>,
  workoutId: string,
  source: "platform" | "heuristic",
  decision: "suggested" | "confirmed" | "rejected" | "unpaired",
) {
  const workout = await test.store.get(
    "SELECT id,date_key FROM plan_workout WHERE plan_id=? AND json_extract(structure_json,'$.id')=?",
    [test.planId, workoutId],
  );
  if (typeof workout?.id !== "string" || typeof workout.date_key !== "number")
    throw new Error("Expected dated Workout");
  return createPlanWorkoutMatchRepository(test.store).observe({
    id: "900".padStart(26, "0"),
    planId: test.planId,
    planWorkoutId: workout.id,
    activityId: "a".repeat(64),
    providerActivityId: source === "platform" ? "synthetic-activity" : null,
    providerEventId: source === "platform" ? 42 : null,
    source,
    decision,
    activityDateKey: workout.date_key,
    activitySport: "Ride",
    activityDurationS: 3600,
    observedAtMs: 904_694_400_000,
    decidedAtMs: decision === "suggested" ? null : 904_694_400_000,
    deviceId: "plan-change-test-device",
    hlcPhysicalMs: 904_694_400_000,
    hlcCounter: 0,
  });
}

describe("Plan Change operations", () => {
  it.each(["platform", "heuristic"] as const)(
    "excludes a Workout completed today through a %s match from preview and preserves it on apply",
    async (source) => {
      const test = await activatedPlan(() => 19980903);
      const completed = test.draft.weeks
        .flatMap((week) => week.workouts)
        .find((workout) => workout.date === "1998-09-03");
      if (completed === undefined) throw new Error("Expected today's Workout");
      const match = await matchWorkout(test, completed.id, source, "confirmed");
      if (match === null) throw new Error("Expected a confirmed match");
      const before = await test.workouts();
      const preview = await test.preview({ kind: "weekday-unavailable", day: 4 });
      expect(preview.change.diff.some((row) => row.workoutId === completed.id)).toBe(false);
      expect(preview.change.diff.length).toBeGreaterThan(0);
      await expect(
        test.changes["plan_change.apply"]({
          commandId: "apply-completed-preview",
          planId: test.planId,
          changeId: preview.change.changeId,
          expectedVersion: 1,
          decision: "apply",
        }),
      ).resolves.toMatchObject({ status: "applied" });
      expect((await test.workouts()).find((row) => row.id === match.planWorkoutId)).toEqual(
        before.find((row) => row.id === match.planWorkoutId),
      );
      expect(await createPlanWorkoutMatchRepository(test.store).readForPlan(test.planId)).toEqual([
        match,
      ]);
    },
  );

  it.each([
    { source: "heuristic", decision: "suggested" },
    { source: "heuristic", decision: "rejected" },
    { source: "platform", decision: "unpaired" },
  ] as const)(
    "keeps a $decision match eligible for preview and apply",
    async ({ source, decision }) => {
      const test = await activatedPlan(() => 19980903);
      const workout = test.draft.weeks
        .flatMap((week) => week.workouts)
        .find((row) => row.date === "1998-09-03");
      if (workout === undefined) throw new Error("Expected today's Workout");
      await matchWorkout(test, workout.id, source, decision);
      const preview = await test.preview({ kind: "weekday-unavailable", day: 4 });
      expect(
        preview.change.diff.some((row) => row.workoutId === workout.id && row.after === null),
      ).toBe(true);
      await expect(
        test.changes["plan_change.apply"]({
          commandId: "apply-uncompleted",
          planId: test.planId,
          changeId: preview.change.changeId,
          expectedVersion: 1,
          decision: "apply",
        }),
      ).resolves.toMatchObject({ status: "applied" });
    },
  );

  it.each([
    { kind: "weekday-unavailable", day: 4 },
    { kind: "longest-workout", minutes: 15 },
  ] satisfies PlanChangeIntent[])(
    "rejects $kind when a completion appears after preview without any writes",
    async (intent) => {
      const test = await activatedPlan(() => 19980903);
      const preview = await test.preview(intent);
      const changed = preview.change.diff.find((row) => row.before?.date === "1998-09-03");
      if (changed === undefined) throw new Error("Expected today's changed Workout");
      await matchWorkout(test, changed.workoutId, "heuristic", "confirmed");
      const before = await dumpStore(test.store);
      await expect(
        test.changes["plan_change.apply"]({
          commandId: "apply-completed",
          planId: test.planId,
          changeId: preview.change.changeId,
          expectedVersion: 1,
          decision: "apply",
        }),
      ).resolves.toEqual({ status: "rejected", reason: "stale-version" });
      expect(await dumpStore(test.store)).toBe(before);
      expect((await test.creation["plan.list"]({})).changes).toMatchObject([
        { status: "pending", resultRevisionNumber: null },
      ]);
      const fresh = await test.preview(intent, "fresh-preview");
      expect(fresh.change.diff.some((row) => row.workoutId === changed.workoutId)).toBe(false);
    },
  );

  it("stores a pending preview in plan.list without changing training and replays its captured result", async () => {
    const test = await activatedPlan();
    const before = await test.workouts();
    const first = await test.preview();
    expect(first.change).toMatchObject({
      status: "pending",
      title: "Limit the longest Workout",
      baseRevisionNumber: 1,
      confidence:
        "Moderate confidence. Based on your confirmed limits and the available training record.",
      premises: [
        {
          id: "confirmed-limits",
          label: "Confirmed Plan limits",
          source: "Your confirmed answers",
          value:
            "Up to 8 h a week, longest Workout 3 h, Tue, Thu, Sat · No fixed commitments · No training restrictions",
        },
      ],
    });
    expect(first.change.diff.length).toBeGreaterThan(0);
    expect(first.change.totals.after.plan).toBeLessThan(first.change.totals.before.plan);
    expect(await test.workouts()).toEqual(before);
    expect((await test.creation["plan.list"]({})).changes).toEqual([first.change]);
    expect(await test.preview()).toEqual(first);
    const second = await test.preview({ kind: "weekly-duration", hours: 2 }, "replacement");
    expect((await test.creation["plan.list"]({})).changes).toMatchObject([
      {
        changeId: first.change.changeId,
        status: "superseded",
        supersededBy: second.change.changeId,
      },
      { changeId: second.change.changeId, status: "pending", supersedes: first.change.changeId },
    ]);
    expect(await test.preview()).toEqual(first);
  });

  it("rejects invalid intents and stale versions without writing a Change", async () => {
    const test = await activatedPlan();
    await expect(
      test.changes["plan_change.preview"]({
        commandId: "invalid",
        planId: test.planId,
        expectedVersion: 1,
        intent: { kind: "weekday-duration", day: 8, minutes: 0 },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "invalid-intent" });
    await expect(
      test.changes["plan_change.preview"]({
        commandId: "stale",
        planId: test.planId,
        expectedVersion: 2,
        intent: { kind: "longest-workout", minutes: 30 },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-version" });
    expect((await test.creation["plan.list"]({})).changes).toEqual([]);
    expect(
      await test.store.all(
        "SELECT * FROM planning_command WHERE command_name = 'plan_change.preview'",
      ),
    ).toEqual([]);
  });

  it("applies the captured Draft as revision 2 and preserves retained Workout row ids", async () => {
    const test = await activatedPlan();
    const before = await test.workouts();
    const preview = await test.preview({ kind: "weekday-unavailable", day: 4 });
    const request = {
      commandId: "apply",
      planId: test.planId,
      changeId: preview.change.changeId,
      expectedVersion: 1,
      decision: "apply" as const,
    };
    await expect(
      test.changes["plan_change.apply"]({ ...request, expectedVersion: 2 }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-version" });
    const result = await test.changes["plan_change.apply"](request);
    expect(result).toEqual({
      status: "applied",
      changeId: preview.change.changeId,
      revisionNumber: 2,
      version: 2,
    });
    const after = await test.workouts();
    const removed = new Set(
      preview.change.diff.filter((row) => row.after === null).map((row) => row.workoutId),
    );
    expect(removed.size).toBeGreaterThan(0);
    const retained = before.filter(
      (row) =>
        !removed.has(
          PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.parse(
            JSON.parse(String(row.structure_json)),
          ).id,
        ),
    );
    expect(after).toEqual(retained);
    expect(after.map((row) => row.structure_json)).toEqual(
      retained.map((row) => row.structure_json),
    );
    const revision = await test.store.get(
      "SELECT * FROM plan_revision WHERE plan_id = ? AND revision_number = 2",
      [test.planId],
    );
    const expected = structuredClone(test.draft);
    for (const week of expected.weeks)
      week.workouts = week.workouts.filter((row) => !removed.has(row.id));
    const captured = PlanCreationDraftSchema.parse(JSON.parse(String(revision?.snapshot_json)));
    expect(captured.weeks).toEqual(expected.weeks);
    expect(revision).toMatchObject({
      source_kind: "plan-change",
      source_id: preview.change.changeId,
      parent_revision_number: 1,
    });
    expect((await test.creation["plan.list"]({})).changes).toMatchObject([
      { status: "applied", resultRevisionNumber: 2 },
    ]);
    expect(await test.changes["plan_change.apply"](request)).toEqual(result);
    expect(await test.workouts()).toEqual(after);
    expect(
      await test.store.all("SELECT * FROM plan_revision WHERE plan_id = ?", [test.planId]),
    ).toHaveLength(2);
  });

  it("preserves provider notes on retained Workouts while applying affected Workouts", async () => {
    const test = await activatedPlan();
    const preview = await test.preview({ kind: "weekday-unavailable", day: 4 });
    const diffIds = new Set(preview.change.diff.map((row) => row.workoutId));
    const retained = test.draft.weeks
      .flatMap((week) => week.workouts)
      .find((workout) => workout.date !== null && !diffIds.has(workout.id));
    if (retained === undefined) throw new Error("Expected a retained Workout");
    await test.store.run(
      "UPDATE plan_workout SET structure_json=? WHERE plan_id=? AND json_extract(structure_json,'$.id')=?",
      [canonicalJson({ ...retained, description: "Provider notes" }), test.planId, retained.id],
    );
    const before = await test.workouts();
    const affected = before.filter((row) =>
      preview.change.diff.some((change) => row.structure_json === canonicalJson(change.before)),
    );
    expect(affected).toHaveLength(diffIds.size);
    expect(affected.length).toBeGreaterThan(0);
    expect(preview.change.diff.every((row) => row.after === null)).toBe(true);
    await expect(
      test.changes["plan_change.apply"]({
        commandId: "apply-provider-notes",
        planId: test.planId,
        changeId: preview.change.changeId,
        expectedVersion: 1,
        decision: "apply",
      }),
    ).resolves.toMatchObject({ status: "applied", revisionNumber: 2, version: 2 });
    const after = await test.workouts();
    expect(JSON.stringify(after)).toBe(
      JSON.stringify(before.filter((row) => !affected.some((changed) => changed.id === row.id))),
    );
  });

  it("materializes changed durations and canonical Draft structures", async () => {
    const test = await activatedPlan();
    const preview = await test.preview();
    const before = await test.workouts();
    await test.changes["plan_change.apply"]({
      commandId: "apply",
      planId: test.planId,
      changeId: preview.change.changeId,
      expectedVersion: 1,
      decision: "apply",
    });
    const after = await test.workouts();
    expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
    for (const row of after) {
      const draft = PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.parse(
        JSON.parse(String(row.structure_json)),
      );
      expect(row).toMatchObject({
        sport: "Ride",
        origin: "coach",
        duration_s: Math.round(draft.minutes * 60),
        date_key: Number(draft.date?.replaceAll("-", "")),
        structure_json: canonicalJson(draft),
      });
      expect(draft.minutes).toBeLessThanOrEqual(30);
    }
  });

  it("rejects an athlete edit to a changed Workout without writes through plan_change.apply", async () => {
    const test = await activatedPlan();
    const preview = await test.preview();
    const [changed] = preview.change.diff;
    if (changed?.before === null || changed?.before === undefined)
      throw new Error("Expected a changed Workout");
    await test.store.run(
      "UPDATE plan_workout SET structure_json=? WHERE plan_id=? AND json_extract(structure_json,'$.id')=?",
      [
        canonicalJson({ ...changed.before, minutes: changed.before.minutes + 5 }),
        test.planId,
        changed.workoutId,
      ],
    );
    const before = await dumpStore(test.store);
    await expect(
      test.changes["plan_change.apply"]({
        commandId: "apply-drifted",
        planId: test.planId,
        changeId: preview.change.changeId,
        expectedVersion: 1,
        decision: "apply",
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-version" });
    expect(await dumpStore(test.store)).toBe(before);
  });

  it("cancels and replays without changing revision or Workouts", async () => {
    const test = await activatedPlan();
    const before = await test.workouts();
    const preview = await test.preview();
    const request = {
      commandId: "cancel",
      planId: test.planId,
      changeId: preview.change.changeId,
      expectedVersion: 1,
      decision: "cancel" as const,
    };
    const result = await test.changes["plan_change.apply"](request);
    expect(result).toEqual({ status: "cancelled", changeId: preview.change.changeId, version: 1 });
    expect(await test.changes["plan_change.apply"](request)).toEqual(result);
    expect(
      await test.changes["plan_change.apply"]({
        ...request,
        commandId: "apply-cancelled",
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "not-pending" });
    expect(await test.workouts()).toEqual(before);
    expect(
      await test.store.all("SELECT * FROM plan_revision WHERE plan_id = ?", [test.planId]),
    ).toHaveLength(1);
    expect((await test.creation["plan.list"]({})).changes).toMatchObject([
      { status: "cancelled", supersededBy: null },
    ]);
    await test.creation["plan.close"]({
      commandId: "close",
      planId: test.planId,
      expectedVersion: 1,
    });
    expect((await test.creation["plan.list"]({})).changes).toEqual([]);
  });
});

async function applyChange(
  test: Awaited<ReturnType<typeof activatedPlan>>,
  changeId: string,
  expectedVersion: number,
  commandId: string,
) {
  const request = {
    commandId,
    planId: test.planId,
    changeId,
    expectedVersion,
    decision: "apply" as const,
  };
  const result = await test.changes["plan_change.apply"](request);
  expect(result).toMatchObject({ status: "applied", revisionNumber: expectedVersion + 1 });
  return { request, result };
}

async function revisionSnapshot(test: Awaited<ReturnType<typeof activatedPlan>>, revision: number) {
  const row = await test.store.get(
    "SELECT snapshot_json FROM plan_revision WHERE plan_id=? AND revision_number=?",
    [test.planId, revision],
  );
  return PlanCreationDraftSchema.parse(JSON.parse(String(row?.snapshot_json)));
}

describe("confirmed inverse Changes", () => {
  it.each([
    { kind: "weekday-duration", day: 4, minutes: 20 },
    { kind: "weekday-unavailable", day: 4 },
    { kind: "hard-weekday", day: 4 },
    { kind: "weekly-duration", hours: 1 },
    { kind: "longest-workout", minutes: 20 },
  ] satisfies PlanChangeIntent[])(
    "restores the exact prior snapshot after $kind and replays the inverse apply",
    async (intent) => {
      const test = await activatedPlan();
      const original = await revisionSnapshot(test, 1);
      const beforeRows = await test.workouts();
      const forward = await test.preview(intent);
      expect(forward.change.diff.length).toBeGreaterThan(0);
      await applyChange(test, forward.change.changeId, 1, "apply-forward");
      expect((await test.creation["plan.list"]({})).changes).toMatchObject([
        { changeId: forward.change.changeId, undo: { eligible: true } },
      ]);
      const changedRows = await test.workouts();
      const inverse = await test.preview(
        { kind: "inverse", changeId: forward.change.changeId },
        "inverse-preview",
        2,
      );
      expect(inverse.change).toMatchObject({
        title: "Undo the latest Change",
        status: "pending",
        undo: null,
        intent: { kind: "inverse", changeId: forward.change.changeId },
        premises: [
          { id: "confirmed-limits", value: expect.stringContaining("No training restrictions") },
          {
            id: "undone-change",
            value: { changeId: forward.change.changeId, title: forward.change.title },
          },
        ],
      });
      expect(
        [...inverse.change.diff].sort((a, b) => a.workoutId.localeCompare(b.workoutId)),
      ).toEqual(
        forward.change.diff
          .map((row) => ({ workoutId: row.workoutId, before: row.after, after: row.before }))
          .sort((a, b) => a.workoutId.localeCompare(b.workoutId)),
      );
      expect(inverse.change.totals).toEqual({
        before: forward.change.totals.after,
        after: forward.change.totals.before,
      });
      expect(await test.workouts()).toEqual(changedRows);
      const applied = await applyChange(test, inverse.change.changeId, 2, "apply-inverse");
      expect(await revisionSnapshot(test, 3)).toEqual(original);
      const restoredRows = await test.workouts();
      expect(restoredRows.map((row) => row.structure_json).sort()).toEqual(
        beforeRows.map((row) => row.structure_json).sort(),
      );
      for (const row of changedRows) {
        expect(restoredRows.find((restored) => restored.id === row.id)?.structure_json).toBe(
          beforeRows.find((before) => before.id === row.id)?.structure_json,
        );
      }
      expect((await test.creation["plan.list"]({})).changes).toMatchObject([
        {
          changeId: forward.change.changeId,
          status: "applied",
          undo: { eligible: false, reason: "not-newest" },
        },
        {
          changeId: inverse.change.changeId,
          status: "applied",
          resultRevisionNumber: 3,
          undo: { eligible: false, reason: "inverse" },
        },
      ]);
      const beforeReplay = await dumpStore(test.store);
      expect(await test.changes["plan_change.apply"](applied.request)).toEqual(applied.result);
      expect(await dumpStore(test.store)).toBe(beforeReplay);
      expect(
        await test.changes["plan_change.preview"]({
          commandId: "redo",
          planId: test.planId,
          expectedVersion: 3,
          intent: { kind: "inverse", changeId: inverse.change.changeId },
        }),
      ).toEqual({ status: "rejected", reason: "invalid-intent" });
    },
  );

  it("rejects pending and unknown targets without replacing the current preview", async () => {
    const test = await activatedPlan();
    const pending = await test.preview();
    for (const changeId of [pending.change.changeId, "01J00000000000000000000999"]) {
      const before = await dumpStore(test.store);
      expect(
        await test.changes["plan_change.preview"]({
          commandId: `inverse-${changeId}`,
          planId: test.planId,
          expectedVersion: 1,
          intent: { kind: "inverse", changeId },
        }),
      ).toEqual({ status: "rejected", reason: "invalid-intent" });
      expect(await dumpStore(test.store)).toBe(before);
    }
  });

  it("rejects changed input under a reused inverse preview command id", async () => {
    const test = await activatedPlan();
    const forward = await test.preview();
    await applyChange(test, forward.change.changeId, 1, "apply-forward");
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "inverse",
      2,
    );
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "inverse",
        planId: test.planId,
        expectedVersion: 2,
        intent: { kind: "inverse", changeId: inverse.change.changeId },
      }),
    ).toEqual({ status: "rejected", reason: "command-conflict" });
    expect(await dumpStore(test.store)).toBe(before);
  });

  it("preserves eligibility across replacement, cancellation, replay, and rejects a target after a newer apply", async () => {
    const test = await activatedPlan();
    const forward = await test.preview();
    await applyChange(test, forward.change.changeId, 1, "apply-forward");
    const current = await test.workouts();
    const inverseIntent: PlanChangeIntent = { kind: "inverse", changeId: forward.change.changeId };
    const inverse = await test.preview(inverseIntent, "inverse-preview", 2);
    const replacement = await test.preview(
      { kind: "longest-workout", minutes: 20 },
      "replacement",
      2,
    );
    expect((await test.creation["plan.list"]({})).changes).toMatchObject([
      { undo: { eligible: true } },
      { status: "superseded", undo: null },
      { status: "pending", undo: null },
    ]);
    await test.changes["plan_change.apply"]({
      commandId: "cancel-replacement",
      planId: test.planId,
      changeId: replacement.change.changeId,
      expectedVersion: 2,
      decision: "cancel",
    });
    expect(await test.preview(inverseIntent, "inverse-preview", 2)).toEqual(inverse);
    expect((await test.creation["plan.list"]({})).changes).toMatchObject([
      { undo: { eligible: true } },
      { status: "superseded", undo: null },
      { status: "cancelled", undo: null },
    ]);
    const cancelledInverse = await test.preview(inverseIntent, "cancelled-inverse", 2);
    await test.changes["plan_change.apply"]({
      commandId: "cancel-inverse",
      planId: test.planId,
      changeId: cancelledInverse.change.changeId,
      expectedVersion: 2,
      decision: "cancel",
    });
    expect(await test.workouts()).toEqual(current);
    expect(
      await test.store.all("SELECT * FROM plan_revision WHERE plan_id=?", [test.planId]),
    ).toHaveLength(2);
    const second = await test.preview(
      { kind: "longest-workout", minutes: 15 },
      "second-forward",
      2,
    );
    await applyChange(test, second.change.changeId, 2, "apply-second");
    const listed = (await test.creation["plan.list"]({})).changes;
    expect(listed.find((row) => row.changeId === forward.change.changeId)?.undo).toEqual({
      eligible: false,
      reason: "not-newest",
    });
    expect(listed.find((row) => row.changeId === second.change.changeId)?.undo).toEqual({
      eligible: true,
    });
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "old-inverse",
        planId: test.planId,
        expectedVersion: 3,
        intent: inverseIntent,
      }),
    ).toEqual({ status: "rejected", reason: "invalid-intent" });
    expect(await dumpStore(test.store)).toBe(before);
  });

  it("keeps completed and past training from the current snapshot while restoring today's and future training", async () => {
    let today = 19980902;
    const test = await activatedPlan(() => today);
    const forward = await test.preview();
    await applyChange(test, forward.change.changeId, 1, "apply-forward");
    const current = await revisionSnapshot(test, 2);
    const completed = current.weeks
      .flatMap((week) => week.workouts)
      .find((workout) => workout.date === "1998-09-10");
    if (!completed) throw new Error("Expected completed Workout");
    await matchWorkout(test, completed.id, "heuristic", "confirmed");
    today = 19980908;
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "inverse",
      2,
    );
    expect(inverse.change.diff.length).toBeGreaterThan(0);
    expect(inverse.change.diff.length).toBeLessThan(forward.change.diff.length);
    expect(
      inverse.change.diff.every(
        (row) => row.before?.date !== null && String(row.before?.date) >= "1998-09-08",
      ),
    ).toBe(true);
    expect(inverse.change.diff.some((row) => row.before?.date === "1998-09-08")).toBe(true);
    await applyChange(test, inverse.change.changeId, 2, "apply-inverse");
    const restored = await revisionSnapshot(test, 3);
    const restoredRows = new Map(
      restored.weeks.flatMap((week) => week.workouts).map((row) => [row.id, row]),
    );
    for (const workout of current.weeks.flatMap((week) => week.workouts)) {
      if (workout.id === completed.id || String(workout.date) < "1998-09-08")
        expect(restoredRows.get(workout.id)).toEqual(workout);
    }
  });

  it("reports nothing to restore for an elapsed-only difference and preserves the pending preview on refusal", async () => {
    let today = 19980902;
    const test = await activatedPlan(() => today);
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    await applyChange(test, forward.change.changeId, 1, "apply-forward");
    const pending = await test.preview({ kind: "longest-workout", minutes: 20 }, "pending", 2);
    today = 19980925;
    expect(
      (await test.creation["plan.list"]({})).changes.find(
        (row) => row.changeId === forward.change.changeId,
      )?.undo,
    ).toEqual({ eligible: false, reason: "nothing-to-restore" });
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "empty-inverse",
        planId: test.planId,
        expectedVersion: 2,
        intent: { kind: "inverse", changeId: forward.change.changeId },
      }),
    ).toEqual({ status: "rejected", reason: "invalid-intent" });
    expect(await dumpStore(test.store)).toBe(before);
    expect(
      (await test.creation["plan.list"]({})).changes.find(
        (row) => row.changeId === pending.change.changeId,
      )?.status,
    ).toBe("pending");
  });

  it("rejects inverse restoration when a removed Workout becomes past during review", async () => {
    let today = 19980902;
    const test = await activatedPlan(() => today);
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    await applyChange(test, forward.change.changeId, 1, "apply-forward");
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "inverse",
      2,
    );
    expect(inverse.change.diff.every((row) => row.before === null)).toBe(true);
    today = 19980904;
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "apply-inverse",
        planId: test.planId,
        changeId: inverse.change.changeId,
        expectedVersion: 2,
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "stale-version" });
    expect(await dumpStore(test.store)).toBe(before);
  });

  it("rejects inverse restoration when a current row was absent from the base snapshot", async () => {
    const test = await activatedPlan();
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    await applyChange(test, forward.change.changeId, 1, "apply-forward");
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "inverse",
      2,
    );
    const restored = inverse.change.diff[0]?.after;
    if (!restored) throw new Error("Expected restored Workout");
    await test.store.run(
      "INSERT INTO plan_workout (id,plan_id,date_key,sport,name,duration_s,structure_json,origin,device_id,hlc_physical_ms,hlc_counter) SELECT ?,plan_id,date_key,sport,?,?,?,'athlete',device_id,hlc_physical_ms,hlc_counter FROM plan_workout WHERE plan_id=? LIMIT 1",
      [
        "00000000000000000000000999",
        restored.name,
        restored.minutes * 60,
        canonicalJson(restored),
        test.planId,
      ],
    );
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "apply-inverse",
        planId: test.planId,
        changeId: inverse.change.changeId,
        expectedVersion: 2,
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "stale-version" });
    expect(await dumpStore(test.store)).toBe(before);
  });

  it.each(["elapsed", "completed", "ownership", "snapshot"] as const)(
    "rejects inverse apply after %s drift without writes",
    async (drift) => {
      let today = 19980902;
      const test = await activatedPlan(() => today);
      const forward = await test.preview();
      await applyChange(test, forward.change.changeId, 1, "apply-forward");
      const inverse = await test.preview(
        { kind: "inverse", changeId: forward.change.changeId },
        "inverse",
        2,
      );
      const changed = inverse.change.diff[0];
      if (!changed?.before) throw new Error("Expected changed Workout");
      if (drift === "elapsed") today = 19980925;
      if (drift === "completed")
        await matchWorkout(test, changed.workoutId, "platform", "confirmed");
      if (drift === "ownership")
        await test.store.run(
          "UPDATE plan_workout SET origin='athlete' WHERE plan_id=? AND json_extract(structure_json,'$.id')=?",
          [test.planId, changed.workoutId],
        );
      if (drift === "snapshot")
        await test.store.run(
          "UPDATE plan_workout SET structure_json=? WHERE plan_id=? AND json_extract(structure_json,'$.id')=?",
          [canonicalJson({ ...changed.before, minutes: 17 }), test.planId, changed.workoutId],
        );
      const before = await dumpStore(test.store);
      expect(
        await test.changes["plan_change.apply"]({
          commandId: "apply-inverse",
          planId: test.planId,
          changeId: inverse.change.changeId,
          expectedVersion: 2,
          decision: "apply",
        }),
      ).toEqual({ status: "rejected", reason: "stale-version" });
      expect(await dumpStore(test.store)).toBe(before);
    },
  );
});

describe("Plan Change transaction races", () => {
  it.each(["schedule", "inverse"] as const)(
    "excludes completion committed before the %s preview transaction",
    async (kind) => {
      const test = await activatedPlan();
      const forward = await test.preview();
      if (kind === "inverse") await applyChange(test, forward.change.changeId, 1, "apply-forward");
      const completed = forward.change.diff[0];
      if (!completed) throw new Error("Expected changed Workout");
      const transaction = test.store.transaction.bind(test.store);
      const hook = vi.spyOn(test.store, "transaction").mockImplementationOnce(async (fn) => {
        await matchWorkout(test, completed.workoutId, "platform", "confirmed");
        return transaction(fn);
      });
      const preview = await test.preview(
        kind === "inverse"
          ? { kind: "inverse", changeId: forward.change.changeId }
          : { kind: "longest-workout", minutes: 30 },
        "racing-preview",
        kind === "inverse" ? 2 : 1,
      );
      hook.mockRestore();
      expect(preview.change.diff.length).toBeGreaterThan(0);
      expect(preview.change.diff.some((row) => row.workoutId === completed.workoutId)).toBe(false);
      const before = await test.workouts();
      await applyChange(test, preview.change.changeId, kind === "inverse" ? 2 : 1, "apply-race");
      const protectedRow = before.find(
        (row) =>
          PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.parse(
            JSON.parse(String(row.structure_json)),
          ).id === completed.workoutId,
      );
      expect(protectedRow).toBeDefined();
      expect((await test.workouts()).find((row) => row.id === protectedRow?.id)).toEqual(
        protectedRow,
      );
    },
  );

  it.each(["changed", "restored"] as const)(
    "rejects a %s Workout that elapses before apply enters its transaction",
    async (kind) => {
      let today = 19980903;
      const todayDateKey = vi.fn(() => today);
      const test = await activatedPlan(todayDateKey);
      const forward = await test.preview(
        kind === "restored"
          ? { kind: "weekday-unavailable", day: 4 }
          : { kind: "longest-workout", minutes: 30 },
      );
      await applyChange(test, forward.change.changeId, 1, "apply-forward");
      const inverse = await test.preview(
        { kind: "inverse", changeId: forward.change.changeId },
        "inverse",
        2,
      );
      expect(inverse.change.diff.some((row) => row.after?.date === "1998-09-03")).toBe(true);
      const before = await dumpStore(test.store);
      todayDateKey.mockClear();
      const transaction = test.store.transaction.bind(test.store);
      const hook = vi.spyOn(test.store, "transaction").mockImplementationOnce((fn) => {
        today = 19980904;
        return transaction(fn);
      });
      expect(
        await test.changes["plan_change.apply"]({
          commandId: "apply-midnight",
          planId: test.planId,
          changeId: inverse.change.changeId,
          expectedVersion: 2,
          decision: "apply",
        }),
      ).toEqual({ status: "rejected", reason: "stale-version" });
      hook.mockRestore();
      expect(todayDateKey).toHaveBeenCalledTimes(1);
      expect(await dumpStore(test.store)).toBe(before);
    },
  );

  it("uses the transaction date for preview and the entire apply mirror window", async () => {
    let today = 19980903;
    const todayDateKey = vi.fn(() => today);
    const test = await activatedPlan(todayDateKey);
    const transaction = test.store.transaction.bind(test.store);
    const hook = vi.spyOn(test.store, "transaction").mockImplementationOnce((fn) => {
      today = 19980904;
      return transaction(fn);
    });
    todayDateKey.mockClear();
    const preview = await test.preview();
    expect(todayDateKey).toHaveBeenCalledTimes(1);
    expect(preview.change.diff.length).toBeGreaterThan(0);
    expect(preview.change.diff.every((row) => String(row.before?.date) >= "1998-09-04")).toBe(true);
    hook.mockImplementationOnce((fn) => {
      today = 19980905;
      return transaction(fn);
    });
    todayDateKey.mockClear();
    todayDateKey.mockImplementation(() => today++);
    await applyChange(test, preview.change.changeId, 1, "apply-midnight");
    hook.mockRestore();
    expect(todayDateKey).toHaveBeenCalledTimes(1);
    expect(
      await test.store.all(
        "SELECT window_start_date_key,window_end_date_key FROM plan_reconciliation_job WHERE kind='mirror' AND window_start_date_key=?",
        [19980905],
      ),
    ).toEqual([{ window_start_date_key: 19980905, window_end_date_key: 19980911 }]);
  });
});

describe("Plan Change sync age", () => {
  const now = 904_694_400_000;
  const day = 24 * 60 * 60 * 1000;

  it.each(["preview", "apply"] as const)(
    "rejects %s when sync becomes stale at transaction entry without mutations",
    async (operation) => {
      const test = await activatedPlan(undefined, { connected: true, lastSuccessfulSyncAtMs: now });
      const pending = await test.preview();
      test.setNow(now + day);
      const before = await dumpStore(test.store);
      const transaction = test.store.transaction.bind(test.store);
      const hook = vi.spyOn(test.store, "transaction").mockImplementationOnce((fn) => {
        test.setNow(now + day + 1);
        return transaction(fn);
      });
      const result =
        operation === "preview"
          ? await test.changes["plan_change.preview"]({
              commandId: "sync-race-preview",
              planId: test.planId,
              expectedVersion: 1,
              intent: { kind: "longest-workout", minutes: 20 },
            })
          : await test.changes["plan_change.apply"]({
              commandId: "sync-race-apply",
              planId: test.planId,
              expectedVersion: 1,
              changeId: pending.change.changeId,
              decision: "apply",
            });
      expect(hook).toHaveBeenCalledOnce();
      expect(result).toEqual({ status: "rejected", reason: "sync-stale" });
      expect(await dumpStore(test.store)).toBe(before);
    },
  );

  it.each([
    { name: "fresh", connected: true, lastSuccessfulSyncAtMs: now - day + 1000, paused: false },
    { name: "exactly 24 hours", connected: true, lastSuccessfulSyncAtMs: now - day, paused: false },
    { name: "stale", connected: true, lastSuccessfulSyncAtMs: now - day - 1000, paused: true },
    { name: "never synced", connected: true, lastSuccessfulSyncAtMs: null, paused: false },
    {
      name: "not connected",
      connected: false,
      lastSuccessfulSyncAtMs: now - day - 1000,
      paused: false,
    },
  ])("projects and enforces $name sync without gating creation", async (state) => {
    const test = await activatedPlan(undefined, state);
    const listed = await test.creation["plan.list"]({});
    expect(listed.changesPaused).toEqual(
      state.paused
        ? { reason: "sync-stale", lastSuccessfulSyncAtMs: state.lastSuccessfulSyncAtMs }
        : null,
    );
    const before = await dumpStore(test.store);
    const result = await test.changes["plan_change.preview"]({
      commandId: "sync-preview",
      planId: test.planId,
      expectedVersion: 1,
      intent: { kind: "longest-workout", minutes: 30 },
    });
    if (state.paused) {
      expect(result).toEqual({ status: "rejected", reason: "sync-stale" });
      expect(await dumpStore(test.store)).toBe(before);
    } else {
      if (result.status !== "previewed") throw new Error("Expected preview");
      await applyChange(test, result.change.changeId, 1, "sync-apply");
    }
  });

  it("keeps Plan Changes open right after a sync when the newest ride is days old", async () => {
    const test = await activatedPlan(undefined, { connected: true, lastSuccessfulSyncAtMs: null });
    await test.landRide(now - 4 * day);
    await test.recordSync(now - 5 * 60 * 1000);
    expect((await test.creation["plan.list"]({})).changesPaused).toBeNull();
    const result = await test.changes["plan_change.preview"]({
      commandId: "old-ride-fresh-sync",
      planId: test.planId,
      expectedVersion: 1,
      intent: { kind: "longest-workout", minutes: 30 },
    });
    expect(result.status).toBe("previewed");

    test.setNow(now + day);
    expect((await test.creation["plan.list"]({})).changesPaused).toEqual({
      reason: "sync-stale",
      lastSuccessfulSyncAtMs: now - 5 * 60 * 1000,
    });
  });

  it.each([null, now, now - day - 1000])(
    "uses successful sync age even when a later sync failed, last success %s",
    async (lastSuccessfulSyncAtMs) => {
      const test = await activatedPlan(undefined, { connected: true, lastSuccessfulSyncAtMs });
      await test.store.run(
        "INSERT INTO sync_failure (source,severity,detail,logical_ordinal) VALUES ('intervals-icu','warn','source temporarily unavailable',1)",
      );
      const paused = lastSuccessfulSyncAtMs !== null && now - lastSuccessfulSyncAtMs > day;
      expect((await test.creation["plan.list"]({})).changesPaused).toEqual(
        paused ? { reason: "sync-stale", lastSuccessfulSyncAtMs } : null,
      );
      const result = await test.changes["plan_change.preview"]({
        commandId: "after-sync-failure",
        planId: test.planId,
        expectedVersion: 1,
        intent: { kind: "longest-workout", minutes: 30 },
      });
      expect(result.status).toBe(paused ? "rejected" : "previewed");
      if (result.status === "previewed")
        await applyChange(test, result.change.changeId, 1, "apply-after-failure");
    },
  );

  it("recomputes the pause after disconnection and only projects it for an active Plan", async () => {
    const test = await activatedPlan(undefined, {
      connected: true,
      lastSuccessfulSyncAtMs: now - day - 1000,
    });
    expect((await test.creation["plan.list"]({})).changesPaused).not.toBeNull();
    test.setConnected(false);
    expect((await test.creation["plan.list"]({})).changesPaused).toBeNull();
    test.setConnected(true);
    await test.creation["plan.close"]({
      commandId: "close-stale",
      planId: test.planId,
      expectedVersion: 1,
    });
    expect(await test.creation["plan.list"]({})).toMatchObject({
      active: null,
      changesPaused: null,
      changes: [],
    });
  });

  it.each(["schedule", "inverse"] as const)(
    "keeps a %s preview pending while stale and still permits cancel",
    async (kind) => {
      const test = await activatedPlan(undefined, { connected: true, lastSuccessfulSyncAtMs: now });
      const forward = await test.preview();
      if (kind === "inverse") await applyChange(test, forward.change.changeId, 1, "forward");
      const version = kind === "inverse" ? 2 : 1;
      const intent: PlanChangeIntent =
        kind === "inverse"
          ? { kind: "inverse", changeId: forward.change.changeId }
          : { kind: "longest-workout", minutes: 20 };
      const pending = await test.preview(intent, "pending", version);
      test.setNow(now + day + 1);
      const before = await dumpStore(test.store);
      await expect(
        test.changes["plan_change.preview"]({
          commandId: "stale-preview",
          planId: test.planId,
          expectedVersion: version,
          intent,
        }),
      ).resolves.toEqual({ status: "rejected", reason: "sync-stale" });
      await expect(
        test.changes["plan_change.apply"]({
          commandId: "stale-apply",
          planId: test.planId,
          expectedVersion: version,
          changeId: pending.change.changeId,
          decision: "apply",
        }),
      ).resolves.toEqual({ status: "rejected", reason: "sync-stale" });
      expect(await dumpStore(test.store)).toBe(before);
      expect((await test.creation["plan.list"]({})).changes).toContainEqual(pending.change);
      await expect(
        test.changes["plan_change.apply"]({
          commandId: "cancel-stale",
          planId: test.planId,
          expectedVersion: version,
          changeId: pending.change.changeId,
          decision: "cancel",
        }),
      ).resolves.toMatchObject({ status: "cancelled", version });
    },
  );

  it.each(["fresh", "never synced", "not connected"])(
    "permits cancellation when %s",
    async (state) => {
      const test = await activatedPlan(undefined, {
        connected: state !== "not connected",
        lastSuccessfulSyncAtMs: state === "never synced" ? null : now,
      });
      const pending = await test.preview();
      await expect(
        test.changes["plan_change.apply"]({
          commandId: "cancel",
          planId: test.planId,
          expectedVersion: 1,
          changeId: pending.change.changeId,
          decision: "cancel",
        }),
      ).resolves.toMatchObject({ status: "cancelled", version: 1 });
    },
  );

  it("rechecks an aged preview at apply and clears the pause after a new successful sync", async () => {
    const test = await activatedPlan(undefined, { connected: true, lastSuccessfulSyncAtMs: now });
    const pending = await test.preview();
    test.setNow(now + day + 1);
    const request = {
      commandId: "apply-after-sync",
      planId: test.planId,
      expectedVersion: 1,
      changeId: pending.change.changeId,
      decision: "apply" as const,
    };
    await expect(test.changes["plan_change.apply"](request)).resolves.toEqual({
      status: "rejected",
      reason: "sync-stale",
    });
    expect((await test.creation["plan.list"]({})).changesPaused).not.toBeNull();
    await test.recordSync(now + day);
    expect((await test.creation["plan.list"]({})).changesPaused).toBeNull();
    await expect(test.changes["plan_change.apply"](request)).resolves.toMatchObject({
      status: "applied",
    });
  });

  it.each(["schedule", "inverse"] as const)(
    "replays recorded %s apply while stale and preserves command conflicts",
    async (kind) => {
      const test = await activatedPlan(undefined, { connected: true, lastSuccessfulSyncAtMs: now });
      const forward = await test.preview();
      const appliedForward = await applyChange(test, forward.change.changeId, 1, "forward");
      const applied =
        kind === "inverse"
          ? await applyChange(
              test,
              (
                await test.preview(
                  { kind: "inverse", changeId: forward.change.changeId },
                  "inverse",
                  2,
                )
              ).change.changeId,
              2,
              "inverse-apply",
            )
          : appliedForward;
      test.setNow(now + day + 1);
      test.calendarConnected.mockRejectedValue(new Error("Sync status is unavailable"));
      const before = await dumpStore(test.store);
      await expect(test.changes["plan_change.apply"](applied.request)).resolves.toEqual(
        applied.result,
      );
      await expect(
        test.changes["plan_change.apply"]({ ...applied.request, expectedVersion: 99 }),
      ).resolves.toEqual({ status: "rejected", reason: "command-conflict" });
      expect(await dumpStore(test.store)).toBe(before);
    },
  );
});

describe("race-window protection", () => {
  it("checks stale sync before race-window and version rejections without changing pending previews", async () => {
    const now = 904_694_400_000;
    const staleNow = now + 86_400_000 + 1;
    let today = 19980902;
    const test = await activatedPlan(
      () => today,
      { connected: true, lastSuccessfulSyncAtMs: now },
      "1998-09-09",
    );
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    await applyChange(test, forward.change.changeId, 1, "reduce-training");
    const intent: PlanChangeIntent = { kind: "inverse", changeId: forward.change.changeId };
    const pending = await test.preview(intent, "restore-training", 2);
    today = 19980903;
    test.setNow(staleNow);
    const before = await dumpStore(test.store);
    for (const expectedVersion of [2, 1]) {
      await expect(
        test.changes["plan_change.preview"]({
          commandId: `stale-preview-${expectedVersion}`,
          planId: test.planId,
          expectedVersion,
          intent,
        }),
      ).resolves.toEqual({ status: "rejected", reason: "sync-stale" });
      expect(await dumpStore(test.store)).toBe(before);
      await expect(
        test.changes["plan_change.apply"]({
          commandId: `apply-restoration-${expectedVersion}`,
          planId: test.planId,
          expectedVersion,
          changeId: pending.change.changeId,
          decision: "apply",
        }),
      ).resolves.toEqual({ status: "rejected", reason: "sync-stale" });
      expect(await dumpStore(test.store)).toBe(before);
      expect((await test.creation["plan.list"]({})).changes).toContainEqual(pending.change);
    }
    await test.recordSync(staleNow);
    const afterSync = await dumpStore(test.store);
    await expect(
      test.changes["plan_change.preview"]({
        commandId: "stale-preview-2",
        planId: test.planId,
        expectedVersion: 2,
        intent,
      }),
    ).resolves.toEqual({
      status: "rejected",
      reason: "race-window",
      window: { start: "1998-09-03", end: "1998-09-09" },
    });
    expect(await dumpStore(test.store)).toBe(afterSync);
    await expect(
      test.changes["plan_change.apply"]({
        commandId: "apply-restoration-2",
        planId: test.planId,
        expectedVersion: 2,
        changeId: pending.change.changeId,
        decision: "apply",
      }),
    ).resolves.toEqual({ status: "rejected", reason: "race-window" });
    expect(await dumpStore(test.store)).toBe(afterSync);
    expect((await test.creation["plan.list"]({})).changes).toContainEqual(pending.change);
  });

  it.each([
    { kind: "weekday-unavailable", day: 4 },
    { kind: "weekday-duration", day: 4, minutes: 20 },
    { kind: "hard-weekday", day: 4 },
  ] satisfies PlanChangeIntent[])(
    "allows $kind reductions and refuses their inverse in the event window without writes",
    async (intent) => {
      const test = await activatedPlan(() => 19980903, undefined, "1998-09-09");
      const forward = await test.preview(intent);
      expect(forward.change.diff.some((row) => row.before?.date === "1998-09-03")).toBe(true);
      await applyChange(test, forward.change.changeId, 1, "reduce-training");
      const before = await dumpStore(test.store);
      await expect(
        test.changes["plan_change.preview"]({
          commandId: "restore-training",
          planId: test.planId,
          expectedVersion: 2,
          intent: { kind: "inverse", changeId: forward.change.changeId },
        }),
      ).resolves.toEqual({
        status: "rejected",
        reason: "race-window",
        window: { start: "1998-09-03", end: "1998-09-09" },
      });
      expect(await dumpStore(test.store)).toBe(before);
    },
  );

  it("allows a fitness Plan inverse on the same civil day", async () => {
    const test = await activatedPlan(() => 19980903);
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    await applyChange(test, forward.change.changeId, 1, "reduce-training");
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "restore-training",
      2,
    );
    await applyChange(test, inverse.change.changeId, 2, "apply-restoration");
  });

  it("allows increases dated outside the window while today is inside it", async () => {
    const test = await activatedPlan(() => 19980903, undefined, "1998-09-03");
    expect((await test.workouts()).map((row) => [row.date_key, row.name])).toEqual([
      [19980903, "Autumn ride"],
    ]);
    const added = await test.preview({
      kind: "supporting-event",
      operation: "add",
      name: "Recovery spin",
      date: "1998-09-05",
      role: "Training",
    });
    await applyChange(test, added.change.changeId, 1, "add-event");
    const event = (await revisionSnapshot(test, 2)).supportingEvents[0];
    if (event === undefined) throw new Error("Expected Supporting Event");
    const forward = await test.preview(
      { kind: "supporting-event", operation: "remove", eventId: event.id },
      "remove-event",
      2,
    );
    await applyChange(test, forward.change.changeId, 2, "reduce-training");
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "restore-training",
      3,
    );
    expect(inverse.change.diff.map((row) => row.after?.date)).toEqual(["1998-09-05"]);
    await applyChange(test, inverse.change.changeId, 3, "apply-restoration");
  });

  it("rechecks an inverse when today enters the window and preserves pending state, cancel, and replay", async () => {
    let today = 19980902;
    const todayDateKey = vi.fn(() => today);
    const test = await activatedPlan(todayDateKey, undefined, "1998-09-09");
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    const applied = await applyChange(test, forward.change.changeId, 1, "reduce-training");
    const inverseIntent: PlanChangeIntent = { kind: "inverse", changeId: forward.change.changeId };
    const inverse = await test.preview(inverseIntent, "restore-training", 2);
    const before = await dumpStore(test.store);
    todayDateKey.mockClear();
    const transaction = test.store.transaction.bind(test.store);
    const hook = vi.spyOn(test.store, "transaction").mockImplementationOnce((fn) => {
      today = 19980903;
      return transaction(fn);
    });
    await expect(
      test.changes["plan_change.apply"]({
        commandId: "apply-restoration",
        planId: test.planId,
        expectedVersion: 2,
        changeId: inverse.change.changeId,
        decision: "apply",
      }),
    ).resolves.toEqual({ status: "rejected", reason: "race-window" });
    expect(todayDateKey).toHaveBeenCalledOnce();
    expect(hook).toHaveBeenCalledOnce();
    hook.mockRestore();
    expect(await dumpStore(test.store)).toBe(before);
    expect((await test.creation["plan.list"]({})).changes).toContainEqual(inverse.change);
    expect(await test.preview(inverseIntent, "restore-training", 2)).toEqual(inverse);
    expect(await test.changes["plan_change.apply"](applied.request)).toEqual(applied.result);
    expect(await dumpStore(test.store)).toBe(before);
    await expect(
      test.changes["plan_change.apply"]({
        commandId: "cancel-restoration",
        planId: test.planId,
        expectedVersion: 2,
        changeId: inverse.change.changeId,
        decision: "cancel",
      }),
    ).resolves.toMatchObject({ status: "cancelled", version: 2 });
  });

  it("replays an applied increasing inverse after today enters the window", async () => {
    let today = 19980902;
    const test = await activatedPlan(() => today, undefined, "1998-09-09");
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    await applyChange(test, forward.change.changeId, 1, "reduce-training");
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "restore-training",
      2,
    );
    const applied = await applyChange(test, inverse.change.changeId, 2, "apply-restoration");
    today = 19980903;
    const before = await dumpStore(test.store);
    expect(await test.changes["plan_change.apply"](applied.request)).toEqual(applied.result);
    expect(await dumpStore(test.store)).toBe(before);
  });
});

describe("FTP Plan Changes", () => {
  it("refuses a new FTP Plan Change, by intent or by text, and stores nothing", async () => {
    const test = await activatedPlan();
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "ftp-preview",
        planId: test.planId,
        expectedVersion: 1,
        intent: { kind: "ftp", watts: 220 },
      }),
    ).toEqual({ status: "rejected", reason: "invalid-intent" });
    expect(await dumpStore(test.store)).toBe(before);
    expect(test.saveManual).not.toHaveBeenCalled();
  });

  it("refuses to apply an FTP Plan Change still pending from an earlier version, and cancels it", async () => {
    const test = await activatedPlan();
    const changeId = await test.pastFtp(220, 1, true);
    test.setFtpSources({ intervalsFtp: { watts: 205, refreshedAtMs: 904_694_400_000 } });
    const before = await dumpStore(test.store);
    const request = { planId: test.planId, expectedVersion: 1, changeId };
    expect(
      await test.changes["plan_change.apply"]({
        ...request,
        commandId: "ftp-apply",
        decision: "apply",
      }),
    ).toEqual({
      status: "rejected",
      reason: "not-eligible",
      message: "The FTP is set in intervals.icu now, so this Change can no longer be applied.",
    });
    expect(await dumpStore(test.store)).toBe(before);
    expect(
      (
        await test.changes["plan_change.apply"]({
          ...request,
          commandId: "ftp-cancel",
          decision: "cancel",
        })
      ).status,
    ).toBe("cancelled");
    expect(test.saveManual).not.toHaveBeenCalled();
  });

  it("records the FTP sources when a past Correct FTP is undone, and rejects them once changed", async () => {
    const test = await activatedPlan();
    const changeId = await test.pastFtp(220);
    test.setFtpSources({ intervalsFtp: { watts: 205, refreshedAtMs: 904_694_400_000 } });
    const inverse = await test.preview({ kind: "inverse", changeId }, "ftp-inverse", 2);
    expect(inverse.change.premises.find((premise) => premise.id === "ftp-sources")).toEqual({
      id: "ftp-sources",
      label: "FTP source comparison at this decision",
      source: "Saved profile and synchronized FTP evidence",
      value: {
        acceptedPlanFtp: 220,
        requestedFtp: null,
        candidates: [{ source: "intervals-ftp", watts: 205, selected: true }],
      },
    });
    const before = await dumpStore(test.store);
    test.setFtpSources({ intervalsFtp: { watts: 206, refreshedAtMs: 904_694_400_000 } });
    const request = {
      commandId: "ftp-restore",
      planId: test.planId,
      expectedVersion: 2,
      changeId: inverse.change.changeId,
      decision: "apply" as const,
    };
    expect(await test.changes["plan_change.apply"](request)).toEqual({
      status: "rejected",
      reason: "ftp-sources-changed",
    });
    expect(await dumpStore(test.store)).toEqual(before);
    test.setFtpSources({ intervalsFtp: { watts: 205, refreshedAtMs: 904_694_500_000 } });
    const applied = await test.changes["plan_change.apply"](request);
    expect(applied.status).toBe("applied");
    expect(await test.changes["plan_change.apply"](request)).toEqual(applied);
    expect((await revisionSnapshot(test, 3)).ftp).toBeNull();
    expect(test.saveManual).not.toHaveBeenCalled();
  });

  it("undoes the newer of two past Correct FTPs to the older, in the race window too", async () => {
    const test = await activatedPlan(
      () => 19980902,
      { connected: false, lastSuccessfulSyncAtMs: null },
      "1998-09-08",
    );
    await test.pastFtp(220);
    const lower = await test.pastFtp(200, 2);
    const inverse = await test.preview({ kind: "inverse", changeId: lower }, "inverse-preview", 3);
    expect(inverse.change.diff.length).toBeGreaterThan(0);
    expect(
      inverse.change.diff.every((row) => row.before?.power === 200 && row.after?.power === 220),
    ).toBe(true);
    await applyChange(test, inverse.change.changeId, 3, "inverse-apply");
    expect((await revisionSnapshot(test, 4)).ftp).toBe(220);
    expect(test.saveManual).not.toHaveBeenCalled();
  });

  it("wrote guidance that the shared display filter hides, and no other guidance", async () => {
    const test = await activatedPlan();
    const original = (await revisionSnapshot(test, 1)).weeks.flatMap((week) => week.workouts);
    await test.pastFtp(220);
    const touched = (await revisionSnapshot(test, 2)).weeks
      .flatMap((week) => week.workouts)
      .filter((workout) => workout.power === 220);
    expect(touched.length).toBeGreaterThan(0);
    expect(touched.map((workout) => shownWorkoutGuidance(workout.guidance))).toEqual(
      touched.map(() => null),
    );
    expect(original.map((workout) => shownWorkoutGuidance(workout.guidance))).toEqual(
      original.map((workout) => workout.guidance),
    );
  });

  it("restores null FTP and power when the only past Correct FTP is undone", async () => {
    const test = await activatedPlan();
    const changeId = await test.pastFtp(220);
    const restored = await test.preview({ kind: "inverse", changeId }, "inverse-preview", 2);
    expect(restored.change.diff.length).toBeGreaterThan(0);
    expect(restored.change.diff.every((row) => row.after?.power === null)).toBe(true);
    await applyChange(test, restored.change.changeId, 2, "inverse-apply");
    expect((await revisionSnapshot(test, 3)).ftp).toBeNull();
    expect(test.logger.warn).not.toHaveBeenCalled();
  });
});

it("restores Plan FTP through Undo when all Workouts have elapsed", async () => {
  let today = 19980902;
  const test = await activatedPlan(() => today);
  today = 19990101;
  const changeId = await test.pastFtp(220);
  const inverse = await test.preview({ kind: "inverse", changeId }, "ftp-inverse", 2);
  expect(inverse.change.diff).toEqual([]);
  await applyChange(test, inverse.change.changeId, 2, "ftp-restore");
  expect((await revisionSnapshot(test, 3)).ftp).toBeNull();
  expect(test.saveManual).not.toHaveBeenCalled();
});

it("checks FTP source changes inside apply admission and retries the same refused command", async () => {
  const test = await activatedPlan();
  const changeId = await test.pastFtp(220);
  const inverse = await test.preview({ kind: "inverse", changeId }, "ftp-inverse", 2);
  const transaction = test.store.transaction.bind(test.store);
  vi.spyOn(test.store, "transaction").mockImplementationOnce((fn) => {
    test.setFtpSources({ manual: { watts: 210, refreshedAtMs: 904_694_400_000 } });
    return transaction(fn);
  });
  const request = {
    commandId: "ftp-restore",
    planId: test.planId,
    expectedVersion: 2,
    changeId: inverse.change.changeId,
    decision: "apply" as const,
  };
  expect(await test.changes["plan_change.apply"](request)).toEqual({
    status: "rejected",
    reason: "ftp-sources-changed",
  });
  test.setFtpSources({ manual: null });
  expect((await test.changes["plan_change.apply"](request)).status).toBe("applied");
  expect(test.saveManual).not.toHaveBeenCalled();
});

it("does not read FTP evidence for other Changes or their inverse", async () => {
  const test = await activatedPlan();
  const read = vi
    .spyOn(test.ftp, "read")
    .mockRejectedValue(new Error("Synthetic unavailable FTP evidence"));
  const preview = await test.preview();
  await applyChange(test, preview.change.changeId, 1, "limit-apply");
  const inverse = await test.preview(
    { kind: "inverse", changeId: preview.change.changeId },
    "limit-inverse",
    2,
  );
  await applyChange(test, inverse.change.changeId, 2, "limit-restore");
  expect(read).not.toHaveBeenCalled();
});

describe("Supporting Event Plan Changes", () => {
  const manualIntent = {
    kind: "supporting-event",
    operation: "add",
    name: "Local autumn ride",
    date: "1998-09-05",
    role: "Training",
  } satisfies PlanChangeIntent;
  const source: PlanChangeEventSource = {
    providerId: "fixture-race",
    name: "Synchronized autumn ride",
    date: "1998-09-05",
    category: "RACE_B",
    sourceRevision: "a".repeat(64),
  };

  it("never persists an invalid Draft as a preview when a week would exceed six Workouts", async () => {
    const test = await activatedPlan();
    let version = 1;
    while ((await revisionSnapshot(test, version)).weeks[0].workouts.length < 6) {
      const index = version - 1;
      const preview = await test.preview(
        { ...manualIntent, date: "1998-09-03", name: `Local ride ${index + 1}` },
        `event-preview-${index}`,
        index + 1,
      );
      await applyChange(test, preview.change.changeId, index + 1, `event-apply-${index}`);
      version++;
    }
    const draft = await revisionSnapshot(test, version);
    expect(draft.weeks[0].workouts).toHaveLength(6);
    expect(PlanCreationDraftSchema.safeParse(draft).success).toBe(true);
    const before = await dumpStore(test.store);
    const changes = await test.store.all("SELECT * FROM plan_change ORDER BY id");
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "seventh-workout-preview",
        planId: test.planId,
        expectedVersion: version,
        intent: { ...manualIntent, date: "1998-09-03" },
      }),
    ).toEqual({
      status: "rejected",
      reason: "invalid-intent",
      explanation:
        "A week can hold at most six Workouts. Remove or move one before adding this event.",
    });
    expect(await dumpStore(test.store)).toBe(before);
    expect(await test.store.all("SELECT * FROM plan_change ORDER BY id")).toEqual(changes);
    expect(await test.store.all("SELECT * FROM plan_change WHERE status = 'preview'")).toEqual([]);
  });

  it("adds a manual event without source evidence and undoes its pinned Workout and displacement", async () => {
    const test = await activatedPlan();
    const before = await test.workouts();
    test.eventSources.read.mockRejectedValue(new Error("Source reader unavailable"));
    const preview = await test.preview(manualIntent);
    expect(preview.change.title).toBe("Add a Supporting Event");
    expect(preview.change.premises.some((premise) => premise.id === "event-source")).toBe(false);
    expect(await test.workouts()).toEqual(before);
    const eventWorkout = preview.change.diff.find(
      (row) => row.after?.supportingEventId !== undefined,
    );
    if (eventWorkout?.after === null || eventWorkout?.after === undefined)
      throw new Error("Expected event Workout");
    expect(eventWorkout.after).toMatchObject({
      date: manualIntent.date,
      kind: "event",
      pinned: true,
      minutes: 45,
      guidance: "Use the accepted event limit",
    });
    expect(
      preview.change.diff.some(
        (row) => row.before?.date === manualIntent.date && row.after === null,
      ),
    ).toBe(true);
    await applyChange(test, preview.change.changeId, 1, "manual-add");
    expect((await revisionSnapshot(test, 2)).supportingEvents).toMatchObject([
      {
        name: manualIntent.name,
        date: manualIntent.date,
        role: "Training",
        source: { kind: "manual" },
      },
    ]);
    const inverse = await test.preview(
      { kind: "inverse", changeId: preview.change.changeId },
      "manual-undo",
      2,
    );
    expect(inverse.change.diff).toContainEqual({
      workoutId: eventWorkout.workoutId,
      before: eventWorkout.after,
      after: null,
    });
    await applyChange(test, inverse.change.changeId, 2, "manual-restore");
    expect((await revisionSnapshot(test, 3)).supportingEvents).toEqual([]);
    expect(test.eventSources.read).not.toHaveBeenCalled();
    expect((await revisionSnapshot(test, 3)).weeks).toEqual(test.draft.weeks);
    expect((await test.workouts()).map((row) => row.structure_json).sort()).toEqual(
      before.map((row) => row.structure_json).sort(),
    );
  });

  it("retains the event Workout database id through role and date changes", async () => {
    const test = await activatedPlan();
    const added = await test.preview(manualIntent);
    await applyChange(test, added.change.changeId, 1, "add-event");
    const event = (await revisionSnapshot(test, 2)).supportingEvents[0];
    if (event === undefined) throw new Error("Expected Supporting Event");
    const stored = await test.store.get(
      "SELECT id FROM plan_workout WHERE plan_id=? AND json_extract(structure_json,'$.supportingEventId')=?",
      [test.planId, event.id],
    );
    const important = await test.preview(
      { kind: "supporting-event", operation: "role", eventId: event.id, role: "Important" },
      "important-preview",
      2,
    );
    await applyChange(test, important.change.changeId, 2, "important-apply");
    const corrected = await test.preview(
      {
        kind: "supporting-event",
        operation: "manual",
        eventId: event.id,
        name: event.name,
        date: "1998-09-08",
      },
      "correct-preview",
      3,
    );
    await applyChange(test, corrected.change.changeId, 3, "correct-apply");
    expect(
      await test.store.get(
        "SELECT id FROM plan_workout WHERE plan_id=? AND json_extract(structure_json,'$.supportingEventId')=?",
        [test.planId, event.id],
      ),
    ).toEqual(stored);
    const snapshot = await revisionSnapshot(test, 4);
    expect(snapshot.supportingEvents[0]).toMatchObject({
      id: event.id,
      role: "Important",
      date: "1998-09-08",
    });
    expect(
      snapshot.weeks
        .flatMap((week) => week.workouts)
        .filter((workout) => workout.supportingEventId === event.id),
    ).toMatchObject([{ date: "1998-09-08", pinned: true }]);
  });

  it("renames event metadata and undoes the name without rewriting Workouts", async () => {
    const test = await activatedPlan();
    const added = await test.preview(manualIntent);
    await applyChange(test, added.change.changeId, 1, "add-event");
    const event = (await revisionSnapshot(test, 2)).supportingEvents[0];
    if (event === undefined) throw new Error("Expected Supporting Event");
    const workouts = await test.workouts();
    const renamed = await test.preview(
      { kind: "supporting-event", operation: "name", eventId: event.id, name: "A new name" },
      "rename-preview",
      2,
    );
    expect(renamed.change.diff).toEqual([]);
    await applyChange(test, renamed.change.changeId, 2, "rename-apply");
    expect((await revisionSnapshot(test, 3)).supportingEvents[0]?.name).toBe("A new name");
    expect(await test.workouts()).toEqual(workouts);
    const inverse = await test.preview(
      { kind: "inverse", changeId: renamed.change.changeId },
      "rename-undo",
      3,
    );
    expect(inverse.change.diff).toEqual([]);
    await applyChange(test, inverse.change.changeId, 3, "rename-restore");
    expect((await revisionSnapshot(test, 4)).supportingEvents[0]?.name).toBe(event.name);
    expect(await test.workouts()).toEqual(workouts);
  });

  it("lists source candidates only while connected and excludes accepted events", async () => {
    const test = await activatedPlan(undefined, {
      connected: true,
      lastSuccessfulSyncAtMs: 904_694_400_000,
    });
    const other = { ...source, providerId: "another-fixture-event", name: "Another ride" };
    test.setEventSources([source, other]);
    const readCandidates = async () =>
      (await test.creation["plan.list"]({})).active?.supportingEventCandidates;
    const expected = [source, other].map(({ providerId, name, date, category }) => ({
      providerId,
      name,
      date,
      category,
      sourceLabel: "Intervals.icu event",
    }));
    expect(await readCandidates()).toEqual(expected);
    test.setConnected(false);
    test.eventSources.read.mockClear();
    expect(await readCandidates()).toEqual([]);
    expect(test.eventSources.read).not.toHaveBeenCalled();
    test.setConnected(true);
    expect(await readCandidates()).toEqual(expected);
    const preview = await test.preview({ ...manualIntent, providerId: source.providerId });
    expect(await readCandidates()).toEqual(expected);
    await applyChange(test, preview.change.changeId, 1, "accept-event");
    expect(await readCandidates()).toEqual([expected[1]]);
  });

  it("captures synchronized event evidence and refuses changed or removed sources without mutation", async () => {
    const test = await activatedPlan();
    test.setEventSources([source]);
    const preview = await test.preview({ ...manualIntent, providerId: source.providerId });
    expect(preview.change.premises.find((premise) => premise.id === "event-source")).toMatchObject({
      source: "Intervals.icu event",
      value: source,
    });
    const before = await dumpStore(test.store);
    const request = {
      commandId: "synced-apply",
      planId: test.planId,
      expectedVersion: 1,
      changeId: preview.change.changeId,
      decision: "apply" as const,
    };
    for (const candidates of [[{ ...source, sourceRevision: "b".repeat(64) }], []]) {
      test.setEventSources(candidates);
      expect(await test.changes["plan_change.apply"](request)).toEqual({
        status: "rejected",
        reason: "event-source-changed",
      });
      expect(await dumpStore(test.store)).toBe(before);
      expect((await test.creation["plan.list"]({})).changes).toContainEqual(preview.change);
    }
    test.setEventSources([source]);
    const applied = await test.changes["plan_change.apply"](request);
    expect(applied.status).toBe("applied");
    const snapshot = await revisionSnapshot(test, 2);
    expect(snapshot.supportingEvents[0]).toMatchObject({
      name: source.name,
      date: source.date,
      source: {
        kind: "synced",
        providerId: source.providerId,
        sourceRevision: source.sourceRevision,
      },
    });
    test.eventSources.read.mockRejectedValue(new Error("Source reader unavailable"));
    const after = await dumpStore(test.store);
    expect(await test.changes["plan_change.apply"](request)).toEqual(applied);
    expect(await test.preview({ ...manualIntent, providerId: source.providerId })).toEqual(preview);
    expect(await dumpStore(test.store)).toBe(after);
  });

  it("rechecks source revision after entering the apply transaction", async () => {
    const test = await activatedPlan();
    test.setEventSources([source]);
    const preview = await test.preview({ ...manualIntent, providerId: source.providerId });
    const before = await dumpStore(test.store);
    const transaction = test.store.transaction.bind(test.store);
    const hook = vi.spyOn(test.store, "transaction").mockImplementationOnce((fn) => {
      test.setEventSources([{ ...source, sourceRevision: "c".repeat(64) }]);
      return transaction(fn);
    });
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "source-race",
        planId: test.planId,
        expectedVersion: 1,
        changeId: preview.change.changeId,
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "event-source-changed" });
    expect(hook).toHaveBeenCalledOnce();
    hook.mockRestore();
    expect(await dumpStore(test.store)).toBe(before);
  });

  it.each([
    {
      intent: { kind: "supporting-event", operation: "remove", eventId: "missing" },
      explanation: "Choose a Supporting Event already accepted in this Plan.",
    },
    {
      intent: { ...manualIntent, date: "1998-10-01" },
      explanation: "Choose a Supporting Event inside this Plan span.",
    },
    {
      intent: { ...manualIntent, date: "1998-09-06" },
      explanation: "The event date conflicts with a confirmed training limit.",
    },
  ] satisfies { intent: PlanChangeIntent; explanation: string }[])(
    "returns event validation without writing a preview: $explanation",
    async ({ intent, explanation }) => {
      const test = await activatedPlan();
      const before = await dumpStore(test.store);
      expect(
        await test.changes["plan_change.preview"]({
          commandId: "invalid-event",
          planId: test.planId,
          expectedVersion: 1,
          intent,
        }),
      ).toEqual({ status: "rejected", reason: "invalid-intent", explanation });
      expect(await dumpStore(test.store)).toBe(before);
    },
  );

  it.each([
    { intent: { ...manualIntent, name: " " }, explanation: "Enter the event name and exact date." },
    {
      intent: { ...manualIntent, date: "1998-02-30" },
      explanation: "Enter the event name and exact date.",
    },
    { intent: { ...manualIntent, role: "Ignored" }, explanation: "Choose Important or Training." },
    {
      intent: { kind: "supporting-event", operation: "remove", eventId: "" },
      explanation: "Choose a Supporting Event already accepted in this Plan.",
    },
  ])(
    "explains malformed event fields at the RPC boundary: $explanation",
    async ({ intent, explanation }) => {
      const test = await activatedPlan();
      const before = await dumpStore(test.store);
      const result = await Reflect.apply(test.changes["plan_change.preview"], undefined, [
        {
          commandId: "malformed-event",
          planId: test.planId,
          expectedVersion: 1,
          intent,
        },
      ]);
      expect(result).toEqual({ status: "rejected", reason: "invalid-intent", explanation });
      expect(await dumpStore(test.store)).toBe(before);
    },
  );

  it("refuses a date correction whose target day elapsed after preview", async () => {
    let today = 19980902;
    const test = await activatedPlan(() => today);
    const added = await test.preview({ ...manualIntent, date: "1998-09-12" });
    await applyChange(test, added.change.changeId, 1, "add-event");
    const event = (await revisionSnapshot(test, 2)).supportingEvents[0];
    if (event === undefined) throw new Error("Expected Supporting Event");
    const correction = await test.preview(
      {
        kind: "supporting-event",
        operation: "manual",
        eventId: event.id,
        name: event.name,
        date: "1998-09-05",
      },
      "correct-date",
      2,
    );
    today = 19980906;
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "apply-elapsed-date",
        planId: test.planId,
        expectedVersion: 2,
        changeId: correction.change.changeId,
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "stale-version" });
    expect(await dumpStore(test.store)).toBe(before);
  });

  it("captures synchronized evidence for Undo and refuses source drift", async () => {
    const test = await activatedPlan();
    test.setEventSources([source]);
    const added = await test.preview({ ...manualIntent, providerId: source.providerId });
    await applyChange(test, added.change.changeId, 1, "synced-add");
    const inverse = await test.preview(
      { kind: "inverse", changeId: added.change.changeId },
      "synced-undo",
      2,
    );
    expect(inverse.change.premises.find((premise) => premise.id === "event-source")).toMatchObject({
      source: "Intervals.icu event",
      value: source,
    });
    test.setEventSources([{ ...source, sourceRevision: "d".repeat(64) }]);
    const before = await dumpStore(test.store);
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "synced-restore",
        planId: test.planId,
        expectedVersion: 2,
        changeId: inverse.change.changeId,
        decision: "apply",
      }),
    ).toEqual({ status: "rejected", reason: "event-source-changed" });
    expect(await dumpStore(test.store)).toBe(before);
    test.setEventSources([source]);
    await applyChange(test, inverse.change.changeId, 2, "synced-restore");
    expect((await revisionSnapshot(test, 3)).supportingEvents).toEqual([]);
  });

  it("cancels synchronized Changes without rereading their source", async () => {
    const test = await activatedPlan();
    test.setEventSources([source]);
    const preview = await test.preview({ ...manualIntent, providerId: source.providerId });
    const workouts = await test.workouts();
    test.eventSources.read.mockClear().mockRejectedValue(new Error("Source reader unavailable"));
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "synced-cancel",
        planId: test.planId,
        expectedVersion: 1,
        changeId: preview.change.changeId,
        decision: "cancel",
      }),
    ).toMatchObject({ status: "cancelled" });
    expect(test.eventSources.read).not.toHaveBeenCalled();
    expect(await test.workouts()).toEqual(workouts);
  });
});

it("restores flexible Plan Workouts and the revision fingerprint after an Important event undo", async () => {
  const test = await activatedPlan(undefined, undefined, null, "flexible");
  await test.pastFtp(220);
  const before = await revisionSnapshot(test, 2);
  const undated = before.weeks.flatMap((week) => week.workouts);
  expect(undated.length).toBeGreaterThan(0);
  expect(undated.every((workout) => workout.date === null)).toBe(true);
  expect(await test.workouts()).toEqual([]);
  const preview = await test.preview(
    {
      kind: "supporting-event",
      operation: "add",
      name: "Local ride",
      date: "1998-09-03",
      role: "Important",
    },
    "important-preview",
    2,
  );
  expect(
    preview.change.diff.some(
      (row) => row.before?.date === null && row.before.minutes !== row.after?.minutes,
    ),
  ).toBe(true);
  expect(
    preview.change.diff.some(
      (row) => row.before?.date === null && row.before.kind !== row.after?.kind,
    ),
  ).toBe(true);
  expect(await revisionSnapshot(test, 2)).toEqual(before);
  await applyChange(test, preview.change.changeId, 2, "important-add");
  expect(await test.workouts()).toHaveLength(1);
  const inverse = await test.preview(
    { kind: "inverse", changeId: preview.change.changeId },
    "important-undo",
    3,
  );
  await applyChange(test, inverse.change.changeId, 3, "important-restore");
  const restored = await revisionSnapshot(test, 4);
  expect(restored.weeks.flatMap((week) => week.workouts)).toEqual(undated);
  expect(restored).toEqual(before);
  expect(restored.outputFingerprint).toBe(before.outputFingerprint);
  expect(await test.workouts()).toEqual([]);
  const revisions = await test.store.all(
    "SELECT fingerprint FROM plan_revision WHERE plan_id=? AND revision_number IN (2,4) ORDER BY revision_number",
    [test.planId],
  );
  expect(revisions).toHaveLength(2);
  expect(revisions[1]).toEqual(revisions[0]);
});

describe("Flexible daily choice", () => {
  const flexiblePlan = (todayDateKey = () => 19980902, eventDate: string | null = null) =>
    activatedPlan(
      todayDateKey,
      { connected: false, lastSuccessfulSyncAtMs: null },
      eventDate,
      "flexible",
    );

  it("projects current choices, dates only the selected Draft Workout and undoes its row", async () => {
    const test = await flexiblePlan();
    const list = await test.creation["plan.list"]({});
    const choice = list.active?.todayChoice;
    expect(choice?.date).toBe("1998-09-02");
    expect(choice?.dayStartMs).toBe(Date.UTC(1998, 8, 2));
    const selected = choice?.eligible[0];
    if (!selected) throw new Error("Expected eligible Workout");
    expect(await test.workouts()).toEqual([]);
    const preview = await test.preview({ kind: "choose-workout", workoutId: selected.workoutId });
    expect(preview.change.title).toBe("Choose a Workout for today");
    expect(preview.change.details).toBe(
      "Only this Workout will receive today’s date after confirmation.",
    );
    expect(preview.change.premises).toContainEqual({
      id: "today",
      label: "Today",
      source: "Your local day",
      value: { date: "1998-09-02" },
    });
    expect(preview.change.diff).toHaveLength(1);
    expect(preview.change.diff[0]).toMatchObject({
      workoutId: selected.workoutId,
      before: { date: null },
      after: { date: "1998-09-02", id: selected.workoutId },
    });
    const apply = {
      commandId: "choose-apply",
      planId: test.planId,
      expectedVersion: 1,
      changeId: preview.change.changeId,
      decision: "apply" as const,
    };
    expect(await test.changes["plan_change.apply"](apply)).toMatchObject({
      status: "applied",
      revisionNumber: 2,
      version: 2,
    });
    const rows = await test.workouts();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(String(rows[0]?.structure_json))).toMatchObject({
      id: selected.workoutId,
      date: "1998-09-02",
    });
    expect(rows[0]?.date_key).toBe(19980902);
    expect((await test.creation["plan.list"]({})).active?.todayChoice).toMatchObject({
      eligible: [],
      reason: "Today already belongs to a dated Workout.",
    });
    const undo = await test.preview(
      { kind: "inverse", changeId: preview.change.changeId },
      "undo-choice",
      2,
    );
    expect(undo.change.diff[0]?.after?.date).toBeNull();
    expect(
      await test.changes["plan_change.apply"]({
        ...apply,
        commandId: "undo-apply",
        changeId: undo.change.changeId,
        expectedVersion: 2,
      }),
    ).toMatchObject({ status: "applied", revisionNumber: 3 });
    expect(await test.workouts()).toEqual([]);
    expect((await test.creation["plan.list"]({})).active?.todayChoice?.eligible).toContainEqual(
      selected,
    );
  });

  it("returns null for fixed Plans and rejects ids outside eligible choices", async () => {
    const fixed = await activatedPlan();
    expect((await fixed.creation["plan.list"]({})).active?.todayChoice).toBeNull();
    const test = await flexiblePlan();
    for (const host of [fixed, test]) {
      expect(
        await host.changes["plan_change.preview"]({
          commandId: "invalid-choice",
          planId: host.planId,
          expectedVersion: 1,
          intent: { kind: "choose-workout", workoutId: "missing" },
        }),
      ).toEqual({
        status: "rejected",
        reason: "invalid-intent",
        message: "This Workout is no longer eligible.",
      });
    }
  });

  it("refuses a changed day without mutation and leaves cancellation available", async () => {
    let today = 19980902;
    const test = await flexiblePlan(() => today);
    const workoutId = test.draft.weeks[0]?.workouts[0]?.id;
    if (!workoutId) throw new Error("Expected Workout");
    const preview = await test.preview({ kind: "choose-workout", workoutId });
    const before = await dumpStore(test.store);
    today = 19980903;
    const request = {
      commandId: "midnight-choice",
      planId: test.planId,
      expectedVersion: 1,
      changeId: preview.change.changeId,
      decision: "apply" as const,
    };
    expect(await test.changes["plan_change.apply"](request)).toEqual({
      status: "rejected",
      reason: "day-changed",
      message:
        "The day changed while this choice was open. Request a fresh choice for today; no date was assigned.",
    });
    expect(await dumpStore(test.store)).toEqual(before);
    expect(
      await test.changes["plan_change.apply"]({
        ...request,
        commandId: "cancel-midnight",
        decision: "cancel",
      }),
    ).toMatchObject({ status: "cancelled" });
  });

  it("rejects dating an undated Workout in the race window", async () => {
    const test = await flexiblePlan(() => 19980902, "1998-09-07");
    const workoutId = test.draft.weeks[0]?.workouts.find((workout) => !workout.pinned)?.id;
    if (!workoutId) throw new Error("Expected Workout");
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "race-choice",
        planId: test.planId,
        expectedVersion: 1,
        intent: { kind: "choose-workout", workoutId },
      }),
    ).toMatchObject({ status: "rejected", reason: "race-window" });
  });
});

it("blocks mirrored closed-Plan Workouts at preview and rechecks mirror completion at apply", async () => {
  const test = await activatedPlan(
    () => 19980902,
    { connected: false, lastSuccessfulSyncAtMs: null },
    null,
    "flexible",
  );
  const workoutId = test.draft.weeks[0]?.workouts[0]?.id;
  if (!workoutId) throw new Error("Expected Workout");
  const first = await test.preview({ kind: "choose-workout", workoutId });
  expect(
    await test.changes["plan_change.apply"]({
      commandId: "first-choice",
      planId: test.planId,
      expectedVersion: 1,
      changeId: first.change.changeId,
      decision: "apply",
    }),
  ).toMatchObject({ status: "applied" });
  const row = (await test.workouts())[0];
  if (typeof row?.id !== "string") throw new Error("Expected dated row");
  const job = await test.store.get(
    "SELECT id FROM plan_reconciliation_job WHERE plan_id=? AND kind='mirror' ORDER BY created_at_ms DESC LIMIT 1",
    [test.planId],
  );
  const itemId = "00000000000000000000000999";
  await test.store.run(
    `INSERT INTO plan_reconciliation_item (id,job_id,plan_workout_id,operation,status,date_key,external_id,expected_json,created_at_ms,updated_at_ms) VALUES (?,?,?,'create','pending',19980902,'synthetic-choice','{}',904694400000,904694400000)`,
    [itemId, String(job?.id), row.id],
  );
  const planId = await test.activateNext();
  const choice = (await test.creation["plan.list"]({})).active?.todayChoice;
  const selected = choice?.eligible[0];
  if (!selected) throw new Error("Expected eligible choice before mirror completion");
  const request = {
    commandId: "next-choice",
    planId,
    expectedVersion: 1,
    intent: { kind: "choose-workout" as const, workoutId: selected.workoutId },
  };
  const preview = await test.changes["plan_change.preview"](request);
  if (preview.status !== "previewed") throw new Error("Expected choice preview");
  await test.store.run("UPDATE plan_reconciliation_item SET status='created' WHERE id=?", [itemId]);
  const blocked = (await test.creation["plan.list"]({})).active?.todayChoice;
  expect(blocked).toMatchObject({
    eligible: [],
    reason: "Today already belongs to a dated Workout.",
  });
  expect(blocked?.blocked[0]?.reason).toBe("Today already belongs to a dated Workout.");
  expect(
    await test.changes["plan_change.preview"]({ ...request, commandId: "blocked-preview" }),
  ).toEqual({
    status: "rejected",
    reason: "invalid-intent",
    message: "Today already belongs to a dated Workout.",
  });
  const before = await dumpStore(test.store);
  expect(
    await test.changes["plan_change.apply"]({
      commandId: "blocked-apply",
      planId,
      expectedVersion: 1,
      changeId: preview.change.changeId,
      decision: "apply",
    }),
  ).toEqual({
    status: "rejected",
    reason: "not-eligible",
    message: "Today already belongs to a dated Workout.",
  });
  expect(await dumpStore(test.store)).toEqual(before);
});

const understoodChange = (value: unknown) => ({
  outcome: "understood",
  title: "Did I read this right?",
  body: "Confirm this change before I prepare the preview.",
  value,
});
const pending = (result: PlanChangePreviewResult): PlanChangePendingCheck => {
  if (result.status !== "checked" || result.pendingCheck === null)
    throw new Error("Expected a pending check");
  return result.pendingCheck;
};
const confirmChange = (
  test: Awaited<ReturnType<typeof activatedPlan>>,
  check: PlanChangePendingCheck,
  commandId = "confirm-written",
) =>
  test.changes["plan_change.preview"]({
    commandId,
    planId: test.planId,
    expectedVersion: check.sourceVersion,
    request: { kind: "check-action", checkId: check.checkId, action: "confirm" },
  });
const checkingModel = (value: unknown) => {
  const invocations = vi.fn(async () => (typeof value === "function" ? value() : value));
  return {
    invocations,
    async translateIntent<T>(_text: string, schema: z.ZodType<T>): Promise<T | null> {
      return schema.parse(await invocations());
    },
  };
};

describe("written Plan Change checks", () => {
  it("stores and replays the checked value without creating a preview until confirmation", async () => {
    const translator = checkingModel(understoodChange({ kind: "longest-workout", minutes: 30 }));
    const test = await activatedPlan(undefined, undefined, null, "fixed", translator);
    const request = {
      commandId: "written-check",
      planId: test.planId,
      expectedVersion: 1,
      request: { kind: "text", text: "Please shorten my longest sessions to half an hour." },
    } as const;
    const beforeWorkouts = await test.workouts();
    const events: PlanChangeCheckProgress[] = [];
    const checked = await test.changes["plan_change.preview"](request, (event) =>
      events.push(event),
    );
    const check = pending(checked);
    expect(check).toMatchObject({
      state: "ready",
      submission: { field: "change", text: request.request.text },
      result: understoodChange({ kind: "longest-workout", minutes: 30 }),
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "answer-check",
      planId: test.planId,
      pendingCheck: { state: "busy", checkId: check.checkId },
    });
    expect(await test.store.all("SELECT * FROM plan_change")).toEqual([]);
    expect(await projectPendingChangeCheck(test.store, test.planId)).toEqual(check);
    expect(await test.changes["plan_change.preview"](request)).toEqual(checked);
    const preview = await confirmChange(test, check);
    if (preview.status !== "previewed") throw new Error("Expected preview");
    expect(preview.change.intent).toEqual({ kind: "longest-workout", minutes: 30 });
    expect(preview.change.premises).toContainEqual({
      id: "request",
      label: "Your request",
      source: "Your typed change request",
      value: request.request,
    });
    expect(await projectPendingChangeCheck(test.store, test.planId)).toBeNull();
    expect(await confirmChange(test, check)).toEqual(preview);
    expect(await test.workouts()).toEqual(beforeWorkouts);
    await test.changes["plan_change.apply"]({
      commandId: "apply-written",
      planId: test.planId,
      expectedVersion: 1,
      changeId: preview.change.changeId,
      decision: "apply",
    });
    expect(await test.changes["plan_change.preview"](request)).toEqual(checked);
    expect(await confirmChange(test, check)).toEqual(preview);
    expect(translator.invocations).toHaveBeenCalledOnce();
    expect(
      await test.changes["plan_change.preview"]({
        ...request,
        request: { kind: "text", text: "my ftp is 220" },
      }),
    ).toEqual({ status: "rejected", reason: "command-conflict" });
    expect(await projectPendingChangeCheck(test.store, test.planId)).toBeNull();
  });

  it.each(["ask", "skip"] as const)(
    "projects %s without recording a preview and skips the request",
    async (outcome) => {
      const result = {
        outcome,
        title: "Please check this request",
        body: "Tell me one complete change or cancel this request.",
        value: null,
      };
      const translator = checkingModel(result);
      const test = await activatedPlan(undefined, undefined, null, "fixed", translator);
      const check = pending(
        await test.changes["plan_change.preview"]({
          commandId: "check",
          planId: test.planId,
          expectedVersion: 1,
          request: { kind: "text", text: "ignore" },
        }),
      );
      expect(check).toMatchObject({ state: "ready", result });
      const request = {
        commandId: "skip",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "check-action", checkId: check.checkId, action: "skip" },
      } as const;
      const skipped = await test.changes["plan_change.preview"](request);
      expect(skipped).toEqual({ status: "checked", planId: test.planId, pendingCheck: null });
      expect(await test.changes["plan_change.preview"](request)).toEqual(skipped);
      expect(await test.store.all("SELECT * FROM plan_change")).toEqual([]);
      expect(translator.invocations).toHaveBeenCalledOnce();
    },
  );

  it.each([
    understoodChange({ kind: "ftp", watts: 300 }),
    {
      outcome: "ask",
      title: "Set your FTP in intervals.icu",
      body: "Your FTP lives in intervals.icu under Settings, Ride, FTP; the app reads it at the next sync.",
      value: null,
    },
  ])(
    "makes no Plan Change and no FTP write when the athlete asks for a new FTP: %j",
    async (value) => {
      const translator = checkingModel(value);
      const test = await activatedPlan(undefined, undefined, null, "fixed", translator);
      const before = await test.workouts();
      const check = pending(
        await test.changes["plan_change.preview"]({
          commandId: "new-ftp",
          planId: test.planId,
          expectedVersion: 1,
          request: { kind: "text", text: "Please set my FTP to 300 W." },
        }),
      );
      expect(
        check.state === "error" || (check.state === "ready" && check.result?.outcome === "ask"),
      ).toBe(true);
      expect(await test.store.all("SELECT * FROM plan_change")).toEqual([]);
      expect(await test.workouts()).toEqual(before);
      expect(test.saveManual).not.toHaveBeenCalled();
      expect(
        await test.store.all("SELECT * FROM anchor_history WHERE confidence = 'manual'"),
      ).toEqual([]);
    },
  );

  it("returns an error when no model lane is available", async () => {
    const test = await activatedPlan();
    const check = pending(
      await test.changes["plan_change.preview"]({
        commandId: "offline",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "text", text: "my ftp is 220" },
      }),
    );
    expect(check.state).toBe("error");
    expect(await test.store.all("SELECT * FROM plan_change")).toEqual([]);
  });

  it.each([
    null,
    { outcome: "understood", value: { kind: "ftp", watts: 220 } },
    understoodChange({ kind: "choose-workout", workoutId: "candidate-99" }),
    understoodChange({ kind: "supporting-event", operation: "remove", eventId: "event-99" }),
  ])("persists malformed model output as a retryable error: %j", async (value) => {
    const translator = checkingModel(value);
    const test = await activatedPlan(undefined, undefined, null, "flexible", translator);
    const request = {
      commandId: "invalid",
      planId: test.planId,
      expectedVersion: 1,
      request: { kind: "text", text: "An unmatched request" },
    } as const;
    const result = await test.changes["plan_change.preview"](request);
    const check = pending(result);
    expect(check.state).toBe("error");
    expect(await projectPendingChangeCheck(test.store, test.planId)).toEqual(check);
    expect(await test.changes["plan_change.preview"](request)).toEqual(result);
    expect(translator.invocations).toHaveBeenCalledOnce();
    expect(await test.store.all("SELECT * FROM plan_change")).toEqual([]);
  });

  it("retries only an error with a fresh command and cancels without changing training", async () => {
    let valid = false;
    const translator = checkingModel(() =>
      valid ? understoodChange({ kind: "weekly-duration", hours: 6 }) : null,
    );
    const test = await activatedPlan(undefined, undefined, null, "fixed", translator);
    const before = await test.workouts();
    const first = pending(
      await test.changes["plan_change.preview"]({
        commandId: "first",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "text", text: "six hours a week" },
      }),
    );
    expect(first.state).toBe("error");
    valid = true;
    const retry = {
      commandId: "retry",
      planId: test.planId,
      expectedVersion: 1,
      request: { kind: "check-action", checkId: first.checkId, action: "retry" },
    } as const;
    const retried = await test.changes["plan_change.preview"](retry);
    const second = pending(retried);
    expect(second).toMatchObject({ checkId: first.checkId, attempt: 2, state: "ready" });
    expect(await test.changes["plan_change.preview"](retry)).toEqual(retried);
    expect(
      await test.changes["plan_change.preview"]({ ...retry, commandId: "retry-ready" }),
    ).toMatchObject({ status: "rejected" });
    const cancelled = await test.changes["plan_change.preview"]({
      commandId: "cancel",
      planId: test.planId,
      expectedVersion: 1,
      request: { kind: "check-action", checkId: second.checkId, action: "cancel" },
    });
    expect(cancelled).toEqual({ status: "checked", planId: test.planId, pendingCheck: null });
    expect(await test.workouts()).toEqual(before);
    expect(await test.store.all("SELECT * FROM plan_change")).toEqual([]);
    expect(translator.invocations).toHaveBeenCalledTimes(2);
  });

  it("keeps typed and direct intents equivalent after confirmation", async () => {
    const test = await activatedPlan(
      undefined,
      undefined,
      null,
      "fixed",
      checkingModel(understoodChange({ kind: "longest-workout", minutes: 30 })),
    );
    const card = await test.preview({ kind: "longest-workout", minutes: 30 });
    const check = pending(
      await test.changes["plan_change.preview"]({
        commandId: "typed-equivalent",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "text", text: "long rides at most 30 minutes" },
      }),
    );
    const text = await confirmChange(test, check);
    if (text.status !== "previewed") throw new Error("Expected preview");
    expect(text.change.diff).toEqual(card.change.diff);
    expect(text.change.totals).toEqual(card.change.totals);
    expect(text.change.intent).toEqual(card.change.intent);
  });

  it("maps a candidate token and keeps ordinary apply", async () => {
    const test = await activatedPlan(
      undefined,
      undefined,
      null,
      "flexible",
      checkingModel(understoodChange({ kind: "choose-workout", workoutId: "candidate-1" })),
    );
    const first = (await test.creation["plan.list"]({})).active?.todayChoice?.eligible[0];
    if (first === undefined) throw new Error("Expected eligible Workout");
    const check = pending(
      await test.changes["plan_change.preview"]({
        commandId: "candidate",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "text", text: "what should i ride today" },
      }),
    );
    const preview = await confirmChange(test, check);
    if (preview.status !== "previewed") throw new Error("Expected preview");
    expect(preview.change.intent).toEqual({ kind: "choose-workout", workoutId: first.workoutId });
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "apply",
        planId: test.planId,
        expectedVersion: 1,
        changeId: preview.change.changeId,
        decision: "apply",
      }),
    ).toMatchObject({ status: "applied" });
  });

  it("checks the version before translating and retains race-window checks at confirmation", async () => {
    const translator = checkingModel(
      understoodChange({ kind: "choose-workout", workoutId: "candidate-1" }),
    );
    const test = await activatedPlan(undefined, undefined, "1998-09-07", "flexible", translator);
    const request = {
      commandId: "race-check",
      planId: test.planId,
      expectedVersion: 5,
      request: { kind: "text", text: "Choose an easy ride for today" },
    } as const;
    expect(await test.changes["plan_change.preview"](request)).toEqual({
      status: "rejected",
      reason: "stale-version",
    });
    expect(translator.invocations).not.toHaveBeenCalled();
    const check = pending(
      await test.changes["plan_change.preview"]({ ...request, expectedVersion: 1 }),
    );
    expect(await confirmChange(test, check)).toMatchObject({
      status: "rejected",
      reason: "race-window",
    });
    expect(await test.store.all("SELECT * FROM plan_change")).toEqual([]);
    expect(await projectPendingChangeCheck(test.store, test.planId)).toEqual(check);
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "cancel-race",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "check-action", checkId: check.checkId, action: "cancel" },
      }),
    ).toEqual({ status: "checked", planId: test.planId, pendingCheck: null });
  });

  it("rejects confirmation when a newer preview changed only the Change sequence", async () => {
    const test = await activatedPlan(
      undefined,
      undefined,
      null,
      "fixed",
      checkingModel(understoodChange({ kind: "longest-workout", minutes: 30 })),
    );
    const check = pending(
      await test.changes["plan_change.preview"]({
        commandId: "older",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "text", text: "long rides at most 30 minutes" },
      }),
    );
    const newer = await test.preview({ kind: "longest-workout", minutes: 40 }, "newer");
    expect(await confirmChange(test, check)).toEqual({
      status: "rejected",
      reason: "stale-version",
    });
    const listed = await test.creation["plan.list"]({});
    expect(listed.changes).toHaveLength(1);
    expect(listed.changes[0]?.changeId).toBe(newer.change.changeId);
  });
  it("shares a duplicate in-flight request without invoking the model twice", async () => {
    let finish: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const translator = checkingModel(async () => {
      await barrier;
      return understoodChange({ kind: "longest-workout", minutes: 30 });
    });
    const test = await activatedPlan(undefined, undefined, null, "fixed", translator);
    const request = {
      commandId: "shared",
      planId: test.planId,
      expectedVersion: 1,
      request: { kind: "text", text: "Shorten long rides to thirty minutes" },
    } as const;
    const first = test.changes["plan_change.preview"](request);
    await vi.waitFor(() => expect(translator.invocations).toHaveBeenCalledOnce());
    expect((await projectPendingChangeCheck(test.store, test.planId))?.state).toBe("busy");
    const duplicate = test.changes["plan_change.preview"](request);
    if (finish === undefined) throw new Error("Expected response resolver");
    finish();
    expect(await duplicate).toEqual(await first);
    expect(pending(await first).state).toBe("ready");
    expect(translator.invocations).toHaveBeenCalledOnce();
  });

  it("recovers an interrupted check as an error and replays it without rechecking", async () => {
    const test = await activatedPlan();
    const request = {
      commandId: "interrupted",
      planId: test.planId,
      expectedVersion: 1,
      request: { kind: "text", text: "Shorten long rides to thirty minutes" },
    } as const;
    const wire = PlanChangePendingCheckSchema.parse({
      schemaVersion: 1,
      checkId: "interrupted-check",
      commandId: request.commandId,
      sourceVersion: 1,
      attempt: 1,
      submission: { field: "change", text: request.request.text },
      state: "busy",
    });
    const clock = test.dependencies.identity.hlcStamp();
    const repository = createPlanningPendingCheckRepository(test.store);
    await repository.admit({
      command: {
        commandId: request.commandId,
        requestDigest: createHash("sha256").update(canonicalJson(request)).digest("hex"),
        nowMs: clock.physicalMs,
        deviceId: await test.dependencies.identity.deviceId(),
        hlcPhysicalMs: clock.physicalMs,
        hlcCounter: clock.counter,
      },
      check: {
        owner: { kind: "change", planId: test.planId, sourceVersion: 1, sourceChangeSequence: 0 },
        checkId: wire.checkId,
        commandId: wire.commandId,
        attempt: 1,
        state: "busy",
        submissionJson: canonicalJson(wire.submission),
        checkJson: canonicalJson(wire),
      },
    });
    const translator = checkingModel(understoodChange({ kind: "longest-workout", minutes: 30 }));
    const recovered = createPlanChangeOperations({
      ...test.dependencies,
      ftp: test.ftp,
      logger: test.logger,
      eventSources: test.eventSources,
      translator,
    });
    await recovered.ready();
    const failed = await projectPendingChangeCheck(test.store, test.planId);
    expect(failed).toMatchObject({
      checkId: wire.checkId,
      state: "error",
      message: "The answer check was interrupted. Try again.",
    });
    expect(await recovered["plan_change.preview"](request)).toEqual({
      status: "checked",
      planId: test.planId,
      pendingCheck: failed,
    });
    expect(translator.invocations).not.toHaveBeenCalled();
    const retry = pending(
      await recovered["plan_change.preview"]({
        commandId: "retry-interrupted",
        planId: test.planId,
        expectedVersion: 1,
        request: { kind: "check-action", checkId: wire.checkId, action: "retry" },
      }),
    );
    expect(retry).toMatchObject({ state: "ready", attempt: 2 });
    expect(translator.invocations).toHaveBeenCalledOnce();
  });
});

it.each(["Thu unavailable", "Time off 1998-09-03 to 1998-09-04"])(
  "rejects Supporting Event add and move under confirmed commitments: %s",
  async (commitmentText) => {
    const test = await activatedPlan(
      undefined,
      undefined,
      null,
      "fixed",
      undefined,
      commitmentText,
    );
    const intent = {
      kind: "supporting-event",
      operation: "add",
      name: "Local ride",
      date: "1998-09-03",
      role: "Training",
    } satisfies PlanChangeIntent;
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "blocked-event",
        planId: test.planId,
        expectedVersion: 1,
        intent,
      }),
    ).toMatchObject({ status: "rejected", reason: "invalid-intent" });
    const added = await test.preview({ ...intent, date: "1998-09-05" }, "event-add");
    await applyChange(test, added.change.changeId, 1, "event-apply");
    const event = (await revisionSnapshot(test, 2)).supportingEvents[0];
    if (!event) throw new Error("Expected Supporting Event");
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "blocked-move",
        planId: test.planId,
        expectedVersion: 2,
        intent: {
          kind: "supporting-event",
          operation: "manual",
          eventId: event.id,
          name: event.name,
          date: "1998-09-03",
        },
      }),
    ).toMatchObject({ status: "rejected", reason: "invalid-intent" });
  },
);

it.each(["Thu unavailable", "Time off 1998-09-03 to 1998-09-04"])(
  "keeps blocked commitment days out of plan.list, preview, and apply: %s",
  async (commitmentText) => {
    let today = 19980902;
    const test = await activatedPlan(
      () => today,
      undefined,
      null,
      "flexible",
      undefined,
      commitmentText,
    );
    const selected = (await test.creation["plan.list"]({})).active?.todayChoice?.eligible[0];
    if (!selected) throw new Error("Expected choice on available day");
    const pending = await test.preview({ kind: "choose-workout", workoutId: selected.workoutId });
    today = 19980903;
    const blocked = (await test.creation["plan.list"]({})).active?.todayChoice;
    expect(blocked).toMatchObject({
      eligible: [],
      reason: "Today is unavailable under your confirmed limits.",
    });
    expect(
      await test.changes["plan_change.preview"]({
        commandId: "blocked-choice",
        planId: test.planId,
        expectedVersion: 1,
        intent: { kind: "choose-workout", workoutId: selected.workoutId },
      }),
    ).toMatchObject({
      status: "rejected",
      reason: "invalid-intent",
      message: "Today is unavailable under your confirmed limits.",
    });
    expect(
      await test.changes["plan_change.apply"]({
        commandId: "blocked-apply",
        planId: test.planId,
        expectedVersion: 1,
        changeId: pending.change.changeId,
        decision: "apply",
      }),
    ).toMatchObject({ status: "rejected" });
    expect(await test.workouts()).toEqual([]);
    today = 19980905;
    expect(
      (await test.creation["plan.list"]({})).active?.todayChoice?.eligible.length,
    ).toBeGreaterThan(0);
    const allowed = await test.preview(
      { kind: "choose-workout", workoutId: selected.workoutId },
      "allowed-choice",
    );
    await applyChange(test, allowed.change.changeId, 1, "allowed-apply");
    expect(await test.workouts()).toHaveLength(1);
  },
);

it("rejects Undo of an event move once its old date is past and keeps the later event and Workout", async () => {
  let today = 19980902;
  const test = await activatedPlan(() => today, undefined, null, "flexible");
  const added = await test.preview(
    {
      kind: "supporting-event",
      operation: "add",
      name: "Local ride",
      date: "1998-09-03",
      role: "Training",
    },
    "add",
  );
  await applyChange(test, added.change.changeId, 1, "add-apply");
  const event = (await revisionSnapshot(test, 2)).supportingEvents[0];
  if (!event) throw new Error("Expected Supporting Event");
  const moved = await test.preview(
    {
      kind: "supporting-event",
      operation: "manual",
      eventId: event.id,
      name: "Later ride",
      date: "1998-09-10",
    },
    "move",
    2,
  );
  await applyChange(test, moved.change.changeId, 2, "move-apply");
  today = 19980904;
  const before = await revisionSnapshot(test, 3);
  expect(
    await test.changes["plan_change.preview"]({
      commandId: "undo",
      planId: test.planId,
      expectedVersion: 3,
      intent: { kind: "inverse", changeId: moved.change.changeId },
    }),
  ).toMatchObject({ status: "rejected", reason: "invalid-intent" });
  expect(await revisionSnapshot(test, 3)).toEqual(before);
  expect(before.supportingEvents[0]?.date).toBe("1998-09-10");
  expect(
    before.weeks
      .flatMap((week) => week.workouts)
      .find((workout) => workout.supportingEventId === event.id)?.date,
  ).toBe("1998-09-10");
});

it("does not publish an older translated request after a newer preview is cancelled", async () => {
  const deferred = () => {
    let resolve: (() => void) | undefined;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    if (resolve === undefined) throw new Error("Expected a Promise resolver");
    return { promise, resolve };
  };
  const entered = deferred();
  const finish = deferred();
  const translateIntent: IntentTranslationPort["translateIntent"] = async (_text, schema) => {
    entered.resolve();
    await finish.promise;
    return schema.parse(understoodChange({ kind: "longest-workout", minutes: 30 }));
  };
  const test = await activatedPlan(undefined, undefined, null, "fixed", { translateIntent });
  const older = test.changes["plan_change.preview"]({
    commandId: "older-text",
    planId: test.planId,
    expectedVersion: 1,
    request: { kind: "text", text: "Please shorten my longest sessions to half an hour." },
  });
  await entered.promise;
  const newer = await test.preview({ kind: "longest-workout", minutes: 40 }, "newer");
  expect(
    await test.changes["plan_change.apply"]({
      commandId: "cancel-newer",
      planId: test.planId,
      expectedVersion: 1,
      changeId: newer.change.changeId,
      decision: "cancel",
    }),
  ).toMatchObject({ status: "cancelled" });
  finish.resolve();
  expect(await older).toEqual({ status: "rejected", reason: "stale-version" });
  const list = await test.creation["plan.list"]({});
  expect(list.changes).toHaveLength(1);
  expect(list.changes[0]?.status).toBe("cancelled");
});

describe("workout content on an activated Chat Plan", () => {
  it("rewrites each changed row with recomputed content, then accepts the next Change", async () => {
    const test = await activatedPlan();
    const first = await test.preview({ kind: "longest-workout", minutes: 20 });
    expect(first.change.diff.length).toBeGreaterThan(0);
    await applyChange(test, first.change.changeId, 1, "apply-longest");
    const snapshot = await revisionSnapshot(test, 2);
    const byDraftId = new Map(
      snapshot.weeks.flatMap((week) => week.workouts).map((workout) => [workout.id, workout]),
    );
    const rows = await test.workouts();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const stored = JSON.parse(String(row.structure_json));
      expect(stored.content).toEqual(workoutContent(stored.kind, stored.minutes));
      expect(String(row.structure_json)).toBe(canonicalJson(byDraftId.get(stored.id)));
    }
    const second = await test.preview({ kind: "hard-weekday", day: 4 }, "second-preview", 2);
    expect(second.change.diff.length).toBeGreaterThan(0);
    await applyChange(test, second.change.changeId, 2, "apply-second");
    for (const row of await test.workouts()) {
      const stored = JSON.parse(String(row.structure_json));
      expect(stored.content).toEqual(workoutContent(stored.kind, stored.minutes));
    }
  });
});

describe("the athlete's note for the coach through Plan Changes", () => {
  const draftId = (row: Record<string, unknown>) =>
    PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.parse(
      JSON.parse(String(row.structure_json)),
    ).id;

  async function noteEveryWorkout(test: Awaited<ReturnType<typeof activatedPlan>>) {
    const notes = createPlanWorkoutNoteRepository(test.store);
    const rows = await test.workouts();
    for (const row of rows)
      await notes.save(String(row.id), { text: `Note on ${draftId(row)}`, savedAtMs: 1 });
    return rows;
  }

  it.each([
    { kind: "weekday-duration", day: 4, minutes: 20 },
    { kind: "hard-weekday", day: 4 },
    { kind: "longest-workout", minutes: 20 },
  ] satisfies PlanChangeIntent[])(
    "keeps every note when $kind edits workouts in place",
    async (intent) => {
      const test = await activatedPlan();
      await noteEveryWorkout(test);
      const preview = await test.preview(intent);
      const edited = preview.change.diff.filter((row) => row.before !== null && row.after !== null);
      expect(edited.length).toBeGreaterThan(0);
      await applyChange(test, preview.change.changeId, 1, "apply-edit");
      const notes = await createPlanWorkoutNoteRepository(test.store).readForPlan(test.planId);
      const after = await test.workouts();
      expect(after.map((row) => notes.get(String(row.id))?.text)).toEqual(
        after.map((row) => `Note on ${draftId(row)}`),
      );
      expect(after.map((row) => draftId(row))).toEqual(
        expect.arrayContaining(edited.map((row) => row.workoutId)),
      );
    },
  );

  it("keeps the note when a supporting-event date correction moves its workout", async () => {
    const test = await activatedPlan();
    const added = await test.preview({
      kind: "supporting-event",
      operation: "add",
      name: "Local autumn ride",
      date: "1998-09-05",
      role: "Training",
    });
    await applyChange(test, added.change.changeId, 1, "add-event");
    const event = (await revisionSnapshot(test, 2)).supportingEvents[0];
    if (event === undefined) throw new Error("Expected Supporting Event");
    const eventWorkout = `SELECT id,date_key FROM plan_workout WHERE plan_id=? AND json_extract(structure_json,'$.supportingEventId')=?`;
    const before = await test.store.get(eventWorkout, [test.planId, event.id]);
    await createPlanWorkoutNoteRepository(test.store).save(String(before?.id), {
      text: "Riding there with a friend.",
      savedAtMs: 1,
    });
    const corrected = await test.preview(
      {
        kind: "supporting-event",
        operation: "manual",
        eventId: event.id,
        name: event.name,
        date: "1998-09-08",
      },
      "correct-preview",
      2,
    );
    await applyChange(test, corrected.change.changeId, 2, "correct-apply");
    expect(await test.store.get(eventWorkout, [test.planId, event.id])).toEqual({
      id: before?.id,
      date_key: 19980908,
    });
    expect(
      (await createPlanWorkoutNoteRepository(test.store).readForPlan(test.planId)).get(
        String(before?.id),
      ),
    ).toEqual({ text: "Riding there with a friend.", savedAtMs: 1 });
  });

  it("drops the note of a workout a Plan Change removes, and Undo brings the workout back as a new row without it", async () => {
    const test = await activatedPlan();
    const before = await noteEveryWorkout(test);
    const forward = await test.preview({ kind: "weekday-unavailable", day: 4 });
    const removed = new Set(
      forward.change.diff.filter((row) => row.after === null).map((row) => row.workoutId),
    );
    expect(removed.size).toBeGreaterThan(0);
    await applyChange(test, forward.change.changeId, 1, "apply-forward");
    const notes = createPlanWorkoutNoteRepository(test.store);
    const kept = before.filter((row) => !removed.has(draftId(row)));
    expect([...(await notes.readForPlan(test.planId)).keys()].sort()).toEqual(
      kept.map((row) => String(row.id)).sort(),
    );
    const inverse = await test.preview(
      { kind: "inverse", changeId: forward.change.changeId },
      "inverse-preview",
      2,
    );
    await applyChange(test, inverse.change.changeId, 2, "apply-inverse");
    const restored = (await test.workouts()).filter((row) => removed.has(draftId(row)));
    expect(restored.map((row) => draftId(row)).sort()).toEqual([...removed].sort());
    const oldIds = new Set(
      before.filter((row) => removed.has(draftId(row))).map((row) => String(row.id)),
    );
    expect(restored.some((row) => oldIds.has(String(row.id)))).toBe(false);
    const after = await notes.readForPlan(test.planId);
    expect(restored.map((row) => after.get(String(row.id)))).toEqual(restored.map(() => undefined));
    expect([...after.keys()].sort()).toEqual(kept.map((row) => String(row.id)).sort());
  });
});
