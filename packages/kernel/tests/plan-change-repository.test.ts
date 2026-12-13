import { createHash } from "node:crypto";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { runMigrations } from "../src/store/migrator.js";
import { MIGRATIONS } from "../src/store/migrations/index.js";
import { createPlanCreationRepository } from "../src/planning/creation-repository.js";
import {
  createPlanChangeRepository,
  type PreviewPlanChangeInput,
} from "../src/planning/change-repository.js";
import type { PlanChangeEnvelope } from "../src/planning/change-envelope.js";
import { openSqliteStorage } from "../../kernel-node/src/sqlite/index.js";

const id = (value: number) => String(value).padStart(26, "0");
const planId = id(11);

/** The Plan Changes as stored; coach plan_change.read derives cancelled and superseded from them. */
async function storedChanges(
  store: { all(sql: string, params: unknown[]): Promise<Record<string, unknown>[]> },
  plan: string,
) {
  const rows = await store.all(
    "SELECT id,status,result_revision_number,diff_json FROM plan_change WHERE plan_id=? ORDER BY status='preview',created_at_ms,id",
    [plan],
  );
  return rows.map((row) => {
    const envelope = JSON.parse(String(row.diff_json)) as { diff: unknown; supersedes: unknown };
    return {
      changeId: row.id,
      status: row.status,
      resultRevisionNumber: row.result_revision_number,
      supersedes: envelope.supersedes,
      diff: envelope.diff,
    };
  });
}
const nowMs = 883_612_800_000;
const stamp = (commandId: string, offset: number) => ({
  commandId,
  requestDigest: "a".repeat(64),
  nowMs: nowMs + offset,
  deviceId: "test-device-1998",
  hlcPhysicalMs: nowMs + offset,
  hlcCounter: 0,
});
const workout = {
  id: "ride",
  name: "Endurance ride",
  kind: "easy",
  date: "1998-01-01",
  minutes: 60,
};
const snapshot = {
  outputFingerprint: "f".repeat(64),
  weeks: [{ number: 1, minutes: 60, workouts: [workout] }],
};
const buildWith =
  (diff: PlanChangeEnvelope["diff"]): PreviewPlanChangeInput["build"] =>
  () => ({
    afterSnapshotJson: JSON.stringify(snapshot),
    envelope: {
      title: "Limit weekly duration",
      intent: { kind: "weekly-duration", hours: 1 },
      diff,
      totals: {
        before: { plan: 60, weeks: [{ number: 1, minutes: 60 }] },
        after: { plan: 60, weeks: [{ number: 1, minutes: 60 }] },
      },
      supersedes: null,
      confidence: "Based on your confirmed limits.",
      premises: [],
    },
  });
const build = buildWith([]);

async function activePlan() {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  const creation = createPlanCreationRepository(store);
  const fingerprint = "f".repeat(64);
  await creation.start({
    command: stamp("start", 1),
    creationId: id(1),
    seed: { schemaVersion: 1, eventCandidates: [] },
  });
  await creation.activate({
    command: stamp("activate", 3),
    incumbent: null,
    creationId: id(1),
    expectedVersion: 1,
    activatedAt: "1998-01-01",
    todayDateKey: 19980101,
    mirrorJobId: id(4),
    revisionId: id(3),
    draft: {
      id: id(2),
      inputSnapshotJson: "{}",
      inputFingerprint: "e".repeat(64),
      outputSnapshotJson: JSON.stringify(snapshot),
      builderId: "cycling",
      builderVersion: "1",
      activationFingerprint: fingerprint,
    },
    materialize: () => ({
      plan: {
        id: planId,
        originId: null,
        name: "Improve fitness",
        primaryGoal: "Ride well",
        startDateKey: 19980101,
        targetDateKey: 19980107,
        status: "active",
        kind: "short_race_preparation",
        totalWeeks: 1,
        weekStartDay: 4,
        structureJson: "{}",
        createdAtMs: nowMs + 3,
        updatedAtMs: nowMs + 3,
        deviceId: "test-device-1998",
        hlcPhysicalMs: nowMs + 3,
        hlcCounter: 0,
      },
      workouts: [
        {
          id: id(31),
          planId,
          dateKey: 19980101,
          sport: "Ride",
          name: workout.name,
          durationS: workout.minutes * 60,
          structureJson: JSON.stringify(workout),
          origin: "coach",
          deviceId: "test-device-1998",
          hlcPhysicalMs: nowMs + 3,
          hlcCounter: 0,
        },
      ],
      snapshotJson: JSON.stringify(snapshot),
    }),
  });
  let sequence = 100;
  const repository = createPlanChangeRepository(store, {
    newId: () => id(++sequence),
    sha256: (value) => createHash("sha256").update(value).digest("hex"),
  });
  const previewInput = (offset: number): PreviewPlanChangeInput => ({
    command: stamp(`preview-${offset}`, offset),
    planId,
    expectedVersion: 1,
    nowMs: nowMs + offset,
    changeId: id(offset),
    build,
  });
  const cancel = (changeId: string) =>
    repository.apply({
      command: stamp("cancel", 30),
      planId,
      changeId,
      expectedVersion: 1,
      decision: "cancel",
      nowMs: nowMs + 30,
      todayDateKey: () => 19980101,
      mirrorJobId: id(6),
      materialize: () => ({ insert: [], update: [], delete: [] }),
    });
  return { store, repository, previewInput, cancel };
}

describe("Plan Change publication sequence", () => {
  it("rejects an older translation after a newer preview is cancelled", async () => {
    const { store, repository, previewInput, cancel } = await activePlan();
    const expectedChangeSequence = await repository.captureChangeSequence(planId);
    const newer = await repository.preview(previewInput(20));
    expect(newer.status).toBe("previewed");
    expect(await cancel(id(20))).toMatchObject({ status: "cancelled", version: 1 });
    const olderBuild = vi.fn(build);
    expect(
      await repository.preview({ ...previewInput(10), expectedChangeSequence, build: olderBuild }),
    ).toEqual({ status: "rejected", reason: "stale-version" });
    expect(olderBuild).not.toHaveBeenCalled();
    expect(await storedChanges(store, planId)).toMatchObject([
      { changeId: id(20), status: "discarded" },
    ]);
    expect(await store.get("SELECT version,current_revision_number FROM planning_plan")).toEqual({
      version: 1,
      current_revision_number: 1,
    });
    expect(
      await repository.preview({
        ...previewInput(40),
        expectedChangeSequence: await repository.captureChangeSequence(planId),
      }),
    ).toMatchObject({ status: "previewed", version: 1 });
  });

  it("invalidates a capture when an already pending preview is cancelled", async () => {
    const { repository, previewInput, cancel } = await activePlan();
    expect(await repository.preview(previewInput(10))).toMatchObject({ status: "previewed" });
    const expectedChangeSequence = await repository.captureChangeSequence(planId);
    expect(await cancel(id(10))).toMatchObject({ status: "cancelled" });
    expect(await repository.preview({ ...previewInput(40), expectedChangeSequence })).toEqual({
      status: "rejected",
      reason: "stale-version",
    });
  });

  it("replays a published command after cancellation without reviving its preview", async () => {
    const { store, repository, previewInput, cancel } = await activePlan();
    const input = {
      ...previewInput(10),
      expectedChangeSequence: await repository.captureChangeSequence(planId),
    };
    const published = await repository.preview(input);
    expect(published.status).toBe("previewed");
    expect(await cancel(id(10))).toMatchObject({ status: "cancelled" });
    expect(await repository.preview(input)).toEqual(published);
    expect(await storedChanges(store, planId)).toMatchObject([
      { changeId: id(10), status: "discarded" },
    ]);
  });
});

describe("Plan Change diff rows", () => {
  const removed = { workoutId: "ride", before: workout, after: null };

  it.each([
    ["an unknown key", { note: { any: "thing" } }],
    ["an unknown reason", { reason: "restriction" }],
  ])("refuses a row with %s and stores no Change", async (_label, extra) => {
    const { store, repository, previewInput } = await activePlan();
    await expect(
      repository.preview({
        ...previewInput(10),
        build: buildWith(JSON.parse(JSON.stringify([{ ...removed, ...extra }]))),
      }),
    ).rejects.toThrow();
    expect(await storedChanges(store, planId)).toEqual([]);
  });

  it.each([
    removed,
    { ...removed, reason: "race-window" },
    { ...removed, reason: "weekly-hours" },
    { ...removed, reason: "hard-week-done" },
  ] satisfies PlanChangeEnvelope["diff"])("stores and reads back the row %o", async (row) => {
    const { store, repository, previewInput } = await activePlan();
    expect(
      await repository.preview({ ...previewInput(10), build: buildWith([row]) }),
    ).toMatchObject({ status: "previewed", change: { diff: [row] } });
    expect(await storedChanges(store, planId)).toMatchObject([{ diff: [row] }]);
  });
});
