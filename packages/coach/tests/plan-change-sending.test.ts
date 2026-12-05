import type { PlanChangeIntent } from "@enduragent/coach-contract";
import { planMirrorExternalId } from "@enduragent/engine";
import { trainingWeek } from "@enduragent/engine/calendar";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { applyReportingIntervals } from "../src/plan-change-sending.js";
import { harness } from "./helpers/calendar-drain-harness.js";

type Harness = Awaited<ReturnType<typeof harness>>;

function isoWeekday(dateKey: number): number {
  const day = new Date(
    Date.UTC(Math.floor(dateKey / 10_000), (Math.floor(dateKey / 100) % 100) - 1, dateKey % 100),
  ).getUTCDay();
  return day === 0 ? 7 : day;
}

function reporting(
  test: Harness,
  options: { connected?: () => boolean; waitMs?: number; today?: () => number } = {},
) {
  return applyReportingIntervals(test.changes["plan_change.apply"], {
    store: test.store,
    calendarConnected: options.connected ?? (() => true),
    todayDateKey: options.today ?? test.today,
    now: test.now,
    changed: () => test.drain.kick().then(() => test.drain.idle()),
    ftp: { athleteId: () => "i1998" },
    ...(options.waitMs === undefined ? {} : { sendWaitMs: options.waitMs }),
  });
}

async function sentPlan(test: Harness) {
  const { planId } = await test.activate();
  await test.approve(planId);
  await test.drain.kick();
  const plan = await test.legacyPlans.read(planId);
  if (plan === undefined) throw new Error("Expected a Plan");
  const workouts = (await test.plans.readWorkouts(planId)).filter(
    (workout) => workout.origin === "coach" && workout.dateKey > test.today(),
  );
  const sent = workouts.filter((workout) =>
    test.onIcu(planId).includes(planMirrorExternalId(planId, workout.id)),
  );
  const later = workouts.filter((workout) => workout.dateKey >= trainingWeek(plan, 4).startDateKey);
  return { planId, sent, later };
}

async function pending(test: Harness, planId: string) {
  const change = await test.store.get(
    "SELECT id FROM plan_change WHERE plan_id=? AND status='preview'",
    [planId],
  );
  return { changeId: z.string().parse(change?.id), version: await version(test, planId) };
}

async function version(test: Harness, planId: string): Promise<number> {
  const plan = await test.store.get("SELECT version FROM planning_plan WHERE plan_id=?", [planId]);
  return z.number().parse(plan?.version);
}

async function applyPending(test: Harness, apply: ReturnType<typeof reporting>, planId: string) {
  const { changeId, version: expectedVersion } = await pending(test, planId);
  return apply({
    commandId: `apply-${changeId}`,
    planId,
    changeId,
    expectedVersion,
    decision: "apply",
  });
}

function eventOf(test: Harness, planId: string, workoutId: string) {
  const event = test.calendar.events.find(
    (entry) => entry.externalId === planMirrorExternalId(planId, workoutId),
  );
  if (event === undefined) throw new Error("Expected the workout on intervals.icu");
  return event;
}

async function previewIntent(test: Harness, planId: string, intent: PlanChangeIntent) {
  const result = await test.changes["plan_change.preview"]({
    commandId: `coach-preview-${intent.kind}`,
    planId,
    expectedVersion: await version(test, planId),
    intent,
  });
  if (result.status !== "previewed") throw new Error(`Expected a preview, got ${result.status}`);
}

describe("Apply to Plan says what intervals.icu really has", () => {
  it("writes a confirmed change at once and says intervals.icu has it", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });

    const result = await applyPending(test, reporting(test), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "written" });
    expect(test.calendar.updates.map((update) => update.name)).toEqual(["Coach rename"]);
  });

  it("says the change is not on intervals.icu yet when its write failed", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });
    test.calendar.failNextUpdate = true;

    const result = await applyPending(test, reporting(test), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "waiting" });
  });

  it("says a slow write is still waiting, not failed, and lets it land afterwards", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });
    test.calendar.delayMs = 50;

    const result = await applyPending(test, reporting(test, { waitMs: 1 }), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "waiting" });
    await test.drain.idle();
    expect(test.calendar.updates.map((update) => update.name)).toEqual(["Coach rename"]);
  });

  it("says a change to a later week goes out with its Training Week, and sends nothing now", async () => {
    const test = await harness();
    const { planId, later } = await sentPlan(test);
    const workout = later[0];
    if (workout === undefined) throw new Error("Expected a workout in a later week");
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });
    const creates = test.calendar.creates.length;

    const result = await applyPending(test, reporting(test), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "later-weeks" });
    expect(test.calendar.updates).toEqual([]);
    expect(test.calendar.creates).toHaveLength(creates);
  });

  it("says the sent weeks have a change that also reaches later weeks", async () => {
    const test = await harness();
    const { planId, sent, later } = await sentPlan(test);
    const day = sent
      .map((workout) => isoWeekday(workout.dateKey))
      .find((weekday) => later.some((workout) => isoWeekday(workout.dateKey) === weekday));
    if (day === undefined) throw new Error("Expected a weekday in sent and later weeks");
    await previewIntent(test, planId, { kind: "weekday-duration", day, minutes: 40 });

    const result = await applyPending(test, reporting(test), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "written-later-weeks" });
    expect(test.calendar.updates.length).toBeGreaterThan(0);
  });

  it("says nothing was sent when intervals.icu is not connected", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });
    test.disconnect();

    const result = await applyPending(test, reporting(test, { connected: () => false }), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "not-connected" });
    expect(test.calendar.updates).toEqual([]);
  });

  it("passes a refused apply through untouched", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });
    const { changeId } = await pending(test, planId);

    const result = await reporting(test)({
      commandId: "stale-apply",
      planId,
      changeId,
      expectedVersion: 999,
      decision: "apply",
    });

    expect(result).toEqual({ status: "rejected", reason: "stale-version" });
  });

  it("says nothing on intervals.icu changed when the only changed workout is the athlete's own", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    const event = eventOf(test, planId, workout.id);
    test.calendar.editByAthlete(event.id, { durationS: (event.durationS ?? 0) + 600 });
    await test.drain.kick();
    await test.drain.idle();
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });

    const result = await applyPending(test, reporting(test), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "unchanged" });
    expect(test.calendar.updates.map((update) => update.name)).not.toContain("Coach rename");
  });

  it("counts a workout the change removed as written once intervals.icu deleted it", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    const event = eventOf(test, planId, workout.id);
    await previewIntent(test, planId, {
      kind: "weekday-unavailable",
      day: isoWeekday(workout.dateKey),
    });

    const result = await applyPending(test, reporting(test), planId);

    expect(test.calendar.deletes).toContain(event.id);
    expect(result).toMatchObject({ status: "applied", intervals: "written" });
  });

  it("says a removed workout is still on intervals.icu while its delete fails", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    await previewIntent(test, planId, {
      kind: "weekday-unavailable",
      day: isoWeekday(workout.dateKey),
    });
    test.calendar.refuseDeletes = true;

    const result = await applyPending(test, reporting(test), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "waiting" });
  });

  it("does not let an earlier stuck delete hold back a later change that was written", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const removed = sent[0];
    if (removed === undefined) throw new Error("Expected a sent workout");
    const day = isoWeekday(removed.dateKey);
    const renamed = sent.find((workout) => isoWeekday(workout.dateKey) !== day);
    if (renamed === undefined) throw new Error("Expected a sent workout on another weekday");
    await previewIntent(test, planId, { kind: "weekday-unavailable", day });
    test.calendar.refuseDeletes = true;
    expect(await applyPending(test, reporting(test), planId)).toMatchObject({
      intervals: "waiting",
    });
    await test.previewWorkoutChange(planId, renamed.id, { name: "Coach rename" });

    const result = await applyPending(test, reporting(test), planId);

    expect(result).toMatchObject({ status: "applied", intervals: "written" });
    expect(test.calendar.updates.map((update) => update.name)).toContain("Coach rename");
  });

  it("keeps a committed apply and says not yet when reading what was sent fails", async () => {
    const test = await harness();
    const { planId, sent } = await sentPlan(test);
    const workout = sent[0];
    if (workout === undefined) throw new Error("Expected a sent workout");
    await test.previewWorkoutChange(planId, workout.id, { name: "Coach rename" });
    const { changeId } = await pending(test, planId);
    const clockFails = () => {
      throw new Error("Synthetic clock failure");
    };

    const result = await applyPending(test, reporting(test, { today: clockFails }), planId);

    expect(result).toMatchObject({ status: "applied", changeId, intervals: "waiting" });
    const stored = await test.store.get("SELECT status FROM plan_change WHERE id=?", [changeId]);
    expect(stored?.status).toBe("applied");
  });
});
