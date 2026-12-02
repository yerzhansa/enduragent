import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  PlanCalendarRpcResultSchema,
  type PlanCalendarRideReview,
  type PlanCalendarRpcParams,
  type PlanCalendarVerdictExpected,
} from "@enduragent/coach-contract";
import { createCoachTextWriter, type CoachTextFacts } from "@enduragent/engine/coach-text-writer";
import type { GenerateResult } from "@enduragent/engine/sport";
import {
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { canonicalJson } from "@enduragent/kernel/archive";
import { encodeStream } from "@enduragent/kernel/ingest";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { landIcuStreams } from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { createFakeRideFiles } from "../../../apps/desktop/tests/helpers/ride-file-fake.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import {
  VERDICT_JOB_MS,
  VERDICT_LEASE_MS,
  type RideVerdictModel,
} from "../src/plan-calendar-review.js";
import {
  reviewRideExternal,
  reviewRideStart,
  seedReviewRide,
  type ReviewRideFacts,
} from "./helpers/review-ride.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";

const MONDAY = 19980105;
const TODAY = 19980114;
const PLAN_ID = `${"0".repeat(25)}P`;
const RIDE = "1".repeat(64);
const START_MS = 904_694_400_000;

function workoutId(index: number): string {
  return `${"0".repeat(24)}${String(10 + index)}`;
}

function planWorkout(index: number, dateKey: number): PlanWorkoutRecord {
  return {
    id: workoutId(index),
    planId: PLAN_ID,
    dateKey,
    sport: "Ride",
    name: `Endurance ${index}`,
    durationS: 3_600,
    structureJson: "{}",
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

interface Pending {
  readonly facts: CoachTextFacts;
  readonly signal: AbortSignal;
  resolve(text: string): void;
  reject(error: Error): void;
}

function scriptedModel() {
  const pending: Pending[] = [];
  let available = true;
  const model: RideVerdictModel = {
    available: () => available,
    writeCoachText: (facts, signal) =>
      new Promise<string>((resolve, reject) => {
        pending.push({ facts, signal, resolve, reject });
      }),
  };
  return {
    model,
    pending,
    setAvailable(next: boolean) {
      available = next;
    },
  };
}

async function harness(
  options: {
    readonly plan?: boolean;
    readonly model?: boolean;
    readonly logger?: { warn(event: string): void };
    readonly writer?: RideVerdictModel;
    readonly extra?: readonly PlanWorkoutRecord[];
    readonly content?: unknown;
    readonly nowMs?: number;
  } = {},
) {
  const rideFiles = createFakeRideFiles();
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  let now = options.nowMs ?? START_MS;
  let sequence = 500;
  const scripted = scriptedModel();
  let held: Promise<void> | null = null;
  let failing = false;
  const process = (): typeof store =>
    new Proxy(store, {
      get(target, property) {
        if (property === "transaction") {
          return async (work: () => Promise<unknown>) => {
            const waiting = held;
            held = null;
            if (waiting !== null) await waiting;
            if (failing) {
              failing = false;
              throw new Error("database is locked");
            }
            return target.transaction(work);
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const operationsOver = (processStore: typeof store) =>
    createPlanCalendarOperations({
      store: processStore,
      calendar: { mirror: createMemoryPlanCalendar().mirror, rideFile: rideFiles.port },
      identity: {
        deviceId: async () => "review-test-device",
        newUlid: () => String(++sequence).padStart(26, "0"),
        hlcStamp: () => ({ physicalMs: now, counter: ++sequence }),
      },
      changes: NO_PLAN_CHANGES,
      todayDateKey: () => TODAY,
      now: () => now,
      calendarConnected: () => true,
      dateKeyOfMs: () => TODAY,
      changed: async () => undefined,
      ...(options.model === false ? {} : { coachText: options.writer ?? scripted.model }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
  let operations = operationsOver(process());
  if (options.plan !== false) {
    await createPlanRepository(store).replace(
      {
        id: PLAN_ID,
        originId: null,
        name: "Synthetic base",
        primaryGoal: "Ride longer",
        startDateKey: MONDAY,
        targetDateKey: null,
        status: "active",
        kind: "full_plan",
        totalWeeks: 12,
        weekStartDay: 1,
        structureJson: "{}",
        createdAtMs: 1,
        updatedAtMs: 1,
        deviceId: "test-device",
        hlcPhysicalMs: 1,
        hlcCounter: 0,
      },
      [
        options.content === undefined
          ? planWorkout(1, MONDAY)
          : {
              ...planWorkout(1, MONDAY),
              structureJson: JSON.stringify({ content: options.content, minutes: 60 }),
            },
        planWorkout(2, MONDAY + 1),
        planWorkout(3, MONDAY + 4),
        ...(options.extra ?? []),
      ],
    );
    await store.run(
      `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
       VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
      [PLAN_ID],
    );
  }
  const ride = (key: string, dateKey: number, facts: ReviewRideFacts) =>
    seedReviewRide(store, key, dateKey, facts);
  const match = (planWorkout: number, decision: "confirmed" | "suggested", dateKey = MONDAY) =>
    createPlanWorkoutMatchRepository(store).observe({
      id: `${"0".repeat(24)}M${planWorkout}`,
      planId: PLAN_ID,
      planWorkoutId: workoutId(planWorkout),
      activityId: RIDE,
      providerActivityId: null,
      providerEventId: null,
      source: "heuristic",
      decision,
      activityDateKey: dateKey,
      activitySport: "cycling",
      activityDurationS: 3_540,
      observedAtMs: 1,
      decidedAtMs: decision === "confirmed" ? 1 : null,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
  const call = async (request: PlanCalendarRpcParams) =>
    PlanCalendarRpcResultSchema.parse(await operations["plan.calendar"](request));
  const reviewOf = async (request: PlanCalendarRpcParams): Promise<PlanCalendarRideReview> => {
    const result = await call(request);
    if (result.status !== "review") throw new Error(`Expected a review, got ${result.status}`);
    return result.review;
  };
  const read = () => reviewOf({ action: "read-review", activityId: RIDE });
  const write = (event: "opens" | "asks-again", expected: PlanCalendarVerdictExpected) =>
    call({ action: "write-verdict", activityId: RIDE, event, expected });
  const settle = async (expected: string) => {
    await vi.waitFor(async () => {
      expect((await read()).verdict.state).toBe(expected);
    });
    return read();
  };
  return {
    store,
    scripted,
    rideFiles,
    ride,
    match,
    call,
    read,
    write,
    settle,
    saveNote: (note: string) => reviewOf({ action: "save-note", activityId: RIDE, note }),
    check: () => reviewOf({ action: "check-file", activityId: RIDE }),
    advance(ms: number) {
      now += ms;
    },
    restart() {
      operations = operationsOver(process());
    },
    failNextTransaction() {
      failing = true;
    },
    holdNextTransaction() {
      let release: () => void = () => undefined;
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => release();
    },
  };
}

async function keptOnFirstOpen(
  h: Awaited<ReturnType<typeof harness>>,
  text = "Steady and on plan.",
) {
  await h.ride(RIDE, MONDAY, { watts: 181 });
  await h.match(1, "confirmed");
  const opened = await h.write("opens", { state: "not-written", replies: 0 });
  expect(opened).toMatchObject({ status: "review", review: { verdict: { state: "writing" } } });
  h.scripted.pending[0]?.resolve(text);
  return h.settle("kept");
}

describe("the coach's verdict on Activity review", () => {
  it("writes the verdict once on first open and not again on a second open", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    expect(await h.read()).toEqual({
      activityId: RIDE,
      verdict: { state: "not-written" },
      replies: 0,
      blocked: "none",
      fileCheckedAtMs: null,
      note: null,
    });
    const opened = await h.write("opens", { state: "not-written", replies: 0 });
    expect(opened).toMatchObject({ review: { verdict: { state: "writing" }, replies: 1 } });
    expect(h.scripted.pending).toHaveLength(1);
    expect(h.scripted.pending[0]?.facts).toMatchObject({
      ride: { date: "1998-01-05", kind: "road", averagePowerW: 181, durationS: 3_540 },
      matched: {
        kind: "workout",
        workout: { date: "1998-01-05", name: "Endurance 1", durationS: 3_600 },
        comparison: { comparedBy: "whole-ride", because: "no-steps" },
        noteBeforeRide: null,
      },
      week: { trainingWeek: 1 },
      recentWeeks: null,
      noteAfterRide: null,
    });
    expect(h.scripted.pending[0]?.facts.week?.workouts.map((workout) => workout.name)).toEqual([
      "Endurance 1",
      "Endurance 2",
      "Endurance 3",
    ]);
    h.scripted.pending[0]?.resolve("Steady and on plan.");
    expect(await h.settle("kept")).toEqual({
      activityId: RIDE,
      verdict: {
        state: "kept",
        text: "Steady and on plan.",
        writtenAtMs: START_MS,
        trigger: "opened",
        from: "file",
        usedPlan: true,
        usedWorkoutNote: false,
        usedRideNote: false,
        marker: { kind: "current" },
      },
      replies: 1,
      blocked: "none",
      fileCheckedAtMs: null,
      note: null,
    });
    const again = await h.write("opens", { state: "kept", replies: 1 });
    expect(again).toMatchObject({ review: { verdict: { state: "kept" }, replies: 1 } });
    expect(h.scripted.pending).toHaveLength(1);
  });

  it("makes a new reply when the athlete presses Write again", async () => {
    const h = await harness();
    await keptOnFirstOpen(h);
    const asked = await h.write("asks-again", { state: "kept", replies: 1 });
    expect(asked).toMatchObject({ review: { verdict: { state: "writing" }, replies: 2 } });
    h.scripted.pending[1]?.resolve("Second look: still steady.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { text: "Second look: still steady.", trigger: "asked", usedRideNote: false },
      replies: 2,
    });
    expect(h.scripted.pending).toHaveLength(2);
  });

  it("keeps a failure honest and writes again when asked", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { heartRate: 131 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.scripted.pending[0]?.reject(new Error("provider down"));
    expect(await h.settle("failed")).toMatchObject({
      verdict: { state: "failed", failedBy: "model", earlier: null },
      replies: 1,
    });
    await h.write("asks-again", { state: "failed", replies: 1 });
    h.scripted.pending[1]?.resolve("Heart rate only, and steady.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { text: "Heart rate only, and steady.", trigger: "asked" },
      replies: 2,
    });
  });

  it("spends nothing when the athlete opens a ride whose verdict the model failed", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.scripted.pending[0]?.reject(new Error("provider down"));
    await h.settle("failed");
    for (let open = 0; open < 2; open += 1) {
      expect(await h.write("opens", { state: "failed", replies: 1 })).toMatchObject({
        review: { verdict: { state: "failed", failedBy: "model" }, replies: 1 },
      });
    }
    expect(h.scripted.pending).toHaveLength(1);
  });

  it("writes a verdict interrupted by a restart again on the next open, once", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.restart();
    h.advance(VERDICT_LEASE_MS);
    expect(await h.read()).toMatchObject({
      verdict: { state: "failed", failedBy: "interrupted" },
      replies: 1,
    });
    await h.write("opens", { state: "failed", replies: 1 });
    expect(h.scripted.pending).toHaveLength(2);
    expect(await h.write("opens", { state: "writing", replies: 2 })).toMatchObject({
      review: { verdict: { state: "writing" }, replies: 2 },
    });
    expect(h.scripted.pending).toHaveLength(2);
    h.scripted.pending[1]?.resolve("Written after the app came back.");
    expect(await h.settle("kept")).toMatchObject({ verdict: { trigger: "opened" }, replies: 2 });
  });

  it("keeps the earlier verdict when Write again fails, with what its meta line needs", async () => {
    const h = await harness();
    await keptOnFirstOpen(h, "The first verdict.");
    await h.call({
      action: "decide-ride",
      planId: PLAN_ID,
      activityId: RIDE,
      expected: { kind: "confirmed", planWorkoutId: workoutId(1) },
      decision: { kind: "extra" },
    });
    await h.write("asks-again", { state: "kept", replies: 1 });
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" }, replies: 2 });
    h.scripted.pending[1]?.reject(new Error("provider down"));
    expect(await h.settle("failed")).toEqual({
      activityId: RIDE,
      verdict: {
        state: "failed",
        failedBy: "model",
        earlier: {
          text: "The first verdict.",
          writtenAtMs: START_MS,
          trigger: "opened",
          from: "file",
          usedPlan: true,
          usedWorkoutNote: false,
          usedRideNote: false,
          marker: { kind: "matched-extra" },
          replies: 1,
        },
      },
      replies: 2,
      blocked: "none",
      fileCheckedAtMs: null,
      note: null,
    });
    await h.write("asks-again", { state: "failed", replies: 2 });
    h.scripted.pending[2]?.resolve("The second verdict.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { text: "The second verdict.", marker: { kind: "current" } },
      replies: 3,
    });
    const row = await h.store.get("SELECT earlier_text FROM activity_review");
    expect(row).toEqual({ earlier_text: null });
  });

  it("writes after the athlete answers the match and marks a kept verdict when the match changes", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "suggested");
    expect(await h.read()).toMatchObject({ blocked: "waiting-for-match" });
    const waiting = await h.write("opens", { state: "not-written", replies: 0 });
    expect(waiting).toMatchObject({ review: { verdict: { state: "not-written" }, replies: 0 } });
    expect(h.scripted.pending).toHaveLength(0);
    const decide = (
      expected: Extract<PlanCalendarRpcParams, { action: "decide-ride" }>["expected"],
      decision: Extract<PlanCalendarRpcParams, { action: "decide-ride" }>["decision"],
    ) => h.call({ action: "decide-ride", planId: PLAN_ID, activityId: RIDE, expected, decision });
    expect(
      await decide(
        { kind: "suggested", planWorkoutId: workoutId(1) },
        { kind: "confirm", planWorkoutId: workoutId(1) },
      ),
    ).toMatchObject({ status: "ride" });
    expect(h.scripted.pending).toHaveLength(1);
    h.scripted.pending[0]?.resolve("Matched and steady.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { trigger: "matched", marker: { kind: "current" } },
      replies: 1,
    });
    await decide({ kind: "confirmed", planWorkoutId: workoutId(1) }, { kind: "extra" });
    expect(await h.read()).toMatchObject({
      verdict: { state: "kept", text: "Matched and steady.", marker: { kind: "matched-extra" } },
      replies: 1,
    });
    await decide({ kind: "none" }, { kind: "rematch", planWorkoutId: workoutId(2) });
    expect(await h.read()).toMatchObject({
      verdict: { state: "kept", marker: { kind: "matched-to", name: "Endurance 2" } },
      replies: 1,
    });
    expect(h.scripted.pending).toHaveLength(1);
    await h.write("asks-again", { state: "kept", replies: 1 });
    h.scripted.pending[1]?.resolve("Now read against Tuesday.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { marker: { kind: "current" } },
      replies: 2,
    });
    expect(h.scripted.pending[1]?.facts.matched).toMatchObject({
      kind: "workout",
      workout: { name: "Endurance 2" },
    });
  });

  it("writes once when two windows or a double click ask at the same time", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    const both = await Promise.all([
      h.write("opens", { state: "not-written", replies: 0 }),
      h.write("opens", { state: "not-written", replies: 0 }),
    ]);
    expect(both.map((result) => result.status).sort()).toEqual(["refused", "review"]);
    expect(both).toContainEqual({ status: "refused", reason: "review-changed" });
    expect(h.scripted.pending).toHaveLength(1);
    h.scripted.pending[0]?.resolve("Once.");
    await h.settle("kept");
    const again = await Promise.all([
      h.write("asks-again", { state: "kept", replies: 1 }),
      h.write("asks-again", { state: "kept", replies: 1 }),
    ]);
    expect(again.map((result) => result.status).sort()).toEqual(["refused", "review"]);
    expect(h.scripted.pending).toHaveLength(2);
  });

  it("writes nothing and says so when no model is configured", async () => {
    const h = await harness({ model: false });
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    expect(await h.read()).toMatchObject({
      verdict: { state: "not-written" },
      blocked: "no-model",
    });
    expect(await h.write("opens", { state: "not-written", replies: 0 })).toMatchObject({
      review: { verdict: { state: "not-written" }, replies: 0, blocked: "no-model" },
    });
    const switchedOff = await harness();
    await switchedOff.ride(RIDE, MONDAY, { watts: 181 });
    switchedOff.scripted.setAvailable(false);
    await switchedOff.write("opens", { state: "not-written", replies: 0 });
    expect(switchedOff.scripted.pending).toHaveLength(0);
    expect(await switchedOff.read()).toMatchObject({ blocked: "no-model", replies: 0 });
  });

  it("never writes a verdict for a ride without file data", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, {});
    await h.match(1, "confirmed");
    expect(await h.read()).toMatchObject({ blocked: "no-file" });
    expect(await h.write("opens", { state: "not-written", replies: 0 })).toMatchObject({
      review: { verdict: { state: "not-written" }, replies: 0 },
    });
    expect(h.scripted.pending).toHaveLength(0);
  });

  it("saves the note without rewriting, and sends it only when the athlete asks again", async () => {
    const h = await harness();
    await keptOnFirstOpen(h);
    expect(await h.saveNote("  Legs heavy after Tuesday.  ")).toMatchObject({
      verdict: { state: "kept", text: "Steady and on plan.", usedRideNote: false },
      replies: 1,
      note: { text: "Legs heavy after Tuesday.", savedAtMs: START_MS },
    });
    await h.write("opens", { state: "kept", replies: 1 });
    expect(h.scripted.pending).toHaveLength(1);
    await h.write("asks-again", { state: "kept", replies: 1 });
    expect(h.scripted.pending[1]?.facts.noteAfterRide).toBe("Legs heavy after Tuesday.");
    h.scripted.pending[1]?.resolve("Heavy legs explain the fade.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { usedRideNote: true, trigger: "asked" },
      note: { text: "Legs heavy after Tuesday." },
    });
    expect(await h.saveNote("   ")).toMatchObject({ note: null, verdict: { state: "kept" } });
  });

  it("leaves the note out of a write the athlete did not ask for", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.restart();
    h.advance(VERDICT_LEASE_MS);
    await h.saveNote("Legs heavy.");
    await h.write("opens", { state: "failed", replies: 1 });
    expect(h.scripted.pending[1]?.facts.noteAfterRide).toBeNull();
  });

  it("fails a write left by an earlier process once its lease ran out, and ignores its late reply", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.restart();
    h.advance(VERDICT_LEASE_MS - 1);
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" } });
    h.advance(1);
    expect(await h.read()).toMatchObject({ verdict: { state: "failed" }, replies: 1 });
    h.scripted.pending[0]?.resolve("Too late.");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await h.read()).toMatchObject({ verdict: { state: "failed" }, replies: 1 });
  });

  it("keeps a new attempt when the reply from an earlier process arrives late", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.restart();
    h.advance(VERDICT_LEASE_MS);
    await h.write("opens", { state: "failed", replies: 1 });
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" }, replies: 2 });
    h.scripted.pending[0]?.resolve("The late reply.");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" }, replies: 2 });
    h.scripted.pending[1]?.resolve("The new reply.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { text: "The new reply." },
      replies: 2,
    });
  });

  it("never abandons a write whose job is still running, even past its lease", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.advance(VERDICT_LEASE_MS + 60_000);
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" }, replies: 1 });
    expect(await h.write("opens", { state: "writing", replies: 1 })).toMatchObject({
      review: { verdict: { state: "writing" }, replies: 1 },
    });
    h.scripted.pending[0]?.resolve("Kept after a long sleep.");
    expect(await h.settle("kept")).toMatchObject({
      verdict: { text: "Kept after a long sleep." },
      replies: 1,
    });
    expect(h.scripted.pending).toHaveLength(1);
  });

  it("keeps a good reply when a slow transaction holds its save past the lease", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    const release = h.holdNextTransaction();
    h.scripted.pending[0]?.resolve("Held but kept.");
    await new Promise((resolve) => setTimeout(resolve, 20));
    h.advance(VERDICT_LEASE_MS + 1);
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" }, replies: 1 });
    release();
    expect(await h.settle("kept")).toMatchObject({
      verdict: { text: "Held but kept." },
      replies: 1,
    });
  });

  it("still abandons a write after a restart, when no job is left to finish it", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    h.restart();
    h.advance(VERDICT_LEASE_MS - 1);
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" } });
    h.advance(1);
    expect(await h.read()).toMatchObject({
      verdict: { state: "failed", failedBy: "interrupted" },
      replies: 1,
    });
  });

  it("ends a reply cut off at the length limit as a model failure that opening does not retry", async () => {
    const replies: Pick<GenerateResult, "text" | "finishReason">[] = [
      { text: "The first verdict.", finishReason: "stop" },
      { text: "", finishReason: "length" },
    ];
    let calls = 0;
    const writer = createCoachTextWriter({
      model: {
        generate: async () => {
          const next = replies[calls] ?? { text: "", finishReason: "length" };
          calls += 1;
          return { ...next, toolCalls: [], usage: {} as GenerateResult["usage"] };
        },
      },
      language: {
        resolveFor: async () => ({ language: "en", source: "preference", locale: "en-US" }),
      },
    });
    const h = await harness({ writer: { available: () => true, ...writer } });
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.write("opens", { state: "not-written", replies: 0 });
    await h.settle("kept");
    await h.write("asks-again", { state: "kept", replies: 1 });
    expect(await h.settle("failed")).toMatchObject({
      verdict: {
        state: "failed",
        failedBy: "model",
        earlier: { text: "The first verdict.", replies: 1 },
      },
      replies: 2,
    });
    await h.write("opens", { state: "failed", replies: 2 });
    await h.write("opens", { state: "failed", replies: 2 });
    expect(calls).toBe(2);
    expect(await h.read()).toMatchObject({
      verdict: { state: "failed", earlier: { text: "The first verdict." } },
      replies: 2,
    });
  });

  it("aborts the call and fails the verdict before its lease runs out", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(h.scripted.pending[0]?.signal.aborted).toBe(false);
      vi.advanceTimersByTime(VERDICT_JOB_MS - 1);
      expect(h.scripted.pending[0]?.signal.aborted).toBe(false);
      vi.advanceTimersByTime(1);
      expect(h.scripted.pending[0]?.signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    expect(VERDICT_JOB_MS).toBeLessThan(VERDICT_LEASE_MS);
    expect(await h.settle("failed")).toMatchObject({
      verdict: { state: "failed", failedBy: "model" },
      replies: 1,
    });
  });

  it("keeps the saved match when the verdict cannot start", async () => {
    const warn = vi.fn();
    const h = await harness({ logger: { warn } });
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "suggested");
    await h.read();
    const available = vi.spyOn(h.scripted.model, "available").mockImplementation(() => {
      throw new Error("model lookup failed");
    });
    expect(
      await h.call({
        action: "decide-ride",
        planId: PLAN_ID,
        activityId: RIDE,
        expected: { kind: "suggested", planWorkoutId: workoutId(1) },
        decision: { kind: "confirm", planWorkoutId: workoutId(1) },
      }),
    ).toMatchObject({ status: "ride", ride: { match: { kind: "confirmed" } } });
    expect(warn).toHaveBeenCalledWith("ride_verdict_not_started");
    available.mockRestore();
  });

  it("writes from the ride's own facts when it falls outside the Plan's weeks", async () => {
    const h = await harness();
    await h.ride(RIDE, 19971229, { watts: 176 });
    await h.write("opens", { state: "not-written", replies: 0 });
    expect(h.scripted.pending[0]?.facts).toMatchObject({
      matched: { kind: "outside-plan" },
      week: null,
    });
    expect(h.scripted.pending[0]?.facts.recentWeeks).toHaveLength(4);
    expect(h.scripted.pending[0]?.facts.recentWeeks?.[3]).toMatchObject({
      start: "1997-12-22",
      end: "1997-12-28",
      rides: 0,
    });
    h.scripted.pending[0]?.resolve("An easy ride before the Plan began.");
    expect(await h.settle("kept")).toMatchObject({ verdict: { usedPlan: false } });
  });

  it("writes from a closed Plan's match and week, as it did while the Plan ran", async () => {
    const h = await harness();
    await h.ride(RIDE, MONDAY, { watts: 181 });
    await h.match(1, "confirmed");
    await h.store.run(
      `UPDATE planning_plan SET status='closed',close_reason='completed',close_actor='system:plan-completion',
       closed_at_ms=2,updated_at_ms=2,version=version+1 WHERE plan_id=?`,
      [PLAN_ID],
    );
    await h.write("opens", { state: "not-written", replies: 0 });
    expect(h.scripted.pending[0]?.facts).toMatchObject({
      matched: { kind: "workout", workout: { name: "Endurance 1" } },
      week: { trainingWeek: 1 },
    });
    h.scripted.pending[0]?.resolve("Steady, as the Plan asked.");
    expect(await h.settle("kept")).toMatchObject({ verdict: { usedPlan: true } });
  });

  it("writes a stopped Plan's week from the workouts up to the day it was stopped", async () => {
    const h = await harness({ extra: [planWorkout(4, TODAY - 1), planWorkout(5, TODAY + 1)] });
    await h.ride(RIDE, TODAY - 1, { watts: 181 });
    await h.match(4, "confirmed", TODAY - 1);
    await h.store.run(
      `UPDATE planning_plan SET status='closed',close_reason='stopped',close_actor='athlete',
       closed_at_ms=2,updated_at_ms=2,version=version+1 WHERE plan_id=?`,
      [PLAN_ID],
    );
    await h.write("opens", { state: "not-written", replies: 0 });
    expect(h.scripted.pending[0]?.facts.week).toEqual({
      trainingWeek: 2,
      workouts: [{ date: "1998-01-13", name: "Endurance 4", durationS: 3_600 }],
    });
  });

  it("writes from the ride and the athlete's recent weeks when there is no Plan", async () => {
    const h = await harness({ plan: false });
    await h.ride(RIDE, MONDAY, { watts: 176 });
    await h.ride("2".repeat(64), 19971210, { watts: 150 });
    await h.ride("3".repeat(64), 19971229, { watts: 160 });
    await h.ride("4".repeat(64), 19980104, { watts: 170 });
    await h.ride("5".repeat(64), 19971207, { watts: 140 });
    await h.write("opens", { state: "not-written", replies: 0 });
    expect(h.scripted.pending[0]?.facts).toMatchObject({
      matched: { kind: "no-plan" },
      week: null,
    });
    expect(h.scripted.pending[0]?.facts.recentWeeks).toEqual([
      { start: "1997-12-08", end: "1997-12-14", rides: 1, durationS: 3_540, load: 52 },
      { start: "1997-12-15", end: "1997-12-21", rides: 0, durationS: 0, load: null },
      { start: "1997-12-22", end: "1997-12-28", rides: 0, durationS: 0, load: null },
      { start: "1997-12-29", end: "1998-01-04", rides: 2, durationS: 7_080, load: 104 },
    ]);
    h.scripted.pending[0]?.resolve("An easy ride.");
    expect(await h.settle("kept")).toMatchObject({ verdict: { usedPlan: false } });
  });

  it("refuses a ride it cannot find", async () => {
    const h = await harness();
    expect(await h.call({ action: "read-review", activityId: "f".repeat(64) })).toEqual({
      status: "refused",
      reason: "review-changed",
    });
  });

  describe("reading the ride's file, steps and notes", () => {
    const CONTENT = {
      version: 1,
      zone: "sweet-spot",
      load: 50,
      why: "sustained-power",
      blocks: [
        {
          kind: "step",
          step: { part: "warm-up", seconds: 600, target: { kind: "steady", percent: 60 } },
        },
        {
          kind: "repeat",
          times: 2,
          steps: [
            { part: "interval", seconds: 480, target: { kind: "range", low: 94, high: 99 } },
            { part: "recovery", seconds: 240, target: { kind: "steady", percent: 50 } },
          ],
        },
        {
          kind: "step",
          step: { part: "cool-down", seconds: 540, target: { kind: "steady", percent: 45 } },
        },
      ],
    };
    const LAPS = [600, 480, 240, 480, 240, 540];
    const LAP_WATTS = [160, 258, 135, 260, 135, 120];
    const EXTERNAL = reviewRideExternal(RIDE, MONDAY);

    function streams() {
      const time: number[] = [];
      const watts: number[] = [];
      let at = 0;
      for (const [index, seconds] of LAPS.entries()) {
        for (let offset = 0; offset < seconds; offset += 1) {
          time.push(at + offset);
          watts.push(LAP_WATTS[index] ?? 0);
        }
        at += seconds;
      }
      return { time, watts };
    }

    async function deviceRide(
      h: Awaited<ReturnType<typeof harness>>,
      file: { readonly fails?: boolean; readonly held?: boolean } = {},
    ) {
      await h.ride(RIDE, MONDAY, { watts: 181, heartRate: 140, dated: true });
      h.rideFiles.seed(
        EXTERNAL,
        { startS: reviewRideStart(MONDAY), movingS: 2_580 },
        {
          laps: LAPS,
          ...file,
        },
      );
      await h.match(1, "confirmed");
    }

    function slowStreams(h: Awaited<ReturnType<typeof harness>>, ms: number) {
      const streams = h.rideFiles.port.streams;
      h.rideFiles.port.streams = (providerActivityId, startS) => {
        h.advance(ms);
        return streams(providerActivityId, startS);
      };
    }

    it("shows the waiting state and writes nothing until the ride's file data arrives", async () => {
      const h = await harness();
      await deviceRide(h);
      expect(await h.read()).toMatchObject({
        verdict: { state: "not-written" },
        blocked: "waiting-for-file",
      });
      expect(await h.write("opens", { state: "not-written", replies: 0 })).toMatchObject({
        review: { verdict: { state: "not-written" }, replies: 0, blocked: "waiting-for-file" },
      });
      expect(h.scripted.pending).toHaveLength(0);
      await landIcuStreams(h.store, EXTERNAL, streams());
      expect(await h.read()).toMatchObject({ blocked: "none" });
      expect(await h.write("opens", { state: "not-written", replies: 0 })).toMatchObject({
        review: { verdict: { state: "writing" }, replies: 1 },
      });
      expect(h.scripted.pending[0]?.facts.ride.recorded).toBe("file");
    });

    it("keeps waiting when the ride's streams come back empty, and never writes from its summary", async () => {
      const h = await harness();
      await deviceRide(h);
      await landIcuStreams(h.store, EXTERNAL, { time: [], watts: [] });
      expect(await h.read()).toMatchObject({ blocked: "waiting-for-file" });
      await h.write("opens", { state: "not-written", replies: 0 });
      await h.call({
        action: "decide-ride",
        planId: PLAN_ID,
        activityId: RIDE,
        expected: { kind: "confirmed", planWorkoutId: workoutId(1) },
        decision: { kind: "extra" },
      });
      expect(await h.read()).toMatchObject({
        verdict: { state: "not-written" },
        replies: 0,
        blocked: "waiting-for-file",
      });
      expect(h.scripted.pending).toHaveLength(0);
    });

    async function summaryTimeStream(h: Awaited<ReturnType<typeof harness>>) {
      const start = reviewRideStart(MONDAY);
      const encoded = encodeStream("time", [start, start + 3_540]);
      await h.store.run(
        "INSERT INTO stream (stream_key, session_key, channel, encoding, sample_rate, n, data) VALUES (?, ?, 'time', ?, NULL, ?, ?)",
        ["e".repeat(64), RIDE, encoded.encoding, encoded.n, encoded.data],
      );
    }

    it("writes a typed-in ride's verdict from its summary past the summary's start-and-end time stream", async () => {
      const h = await harness();
      await h.ride(RIDE, MONDAY, { source: "MANUAL", dated: true });
      await summaryTimeStream(h);
      await h.match(1, "confirmed");
      expect(await h.read()).toMatchObject({ blocked: "none" });
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(h.scripted.pending[0]?.facts.ride.recorded).toBe("typed-in");
      h.scripted.pending[0]?.resolve("Logged an hour, as planned.");
      expect(await h.settle("kept")).toMatchObject({ verdict: { from: "summary" } });
    });

    it("waits for the file of a ride whose only time stream is its summary's start and end", async () => {
      const h = await harness();
      await deviceRide(h);
      await summaryTimeStream(h);
      expect(await h.read()).toMatchObject({ blocked: "waiting-for-file" });
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(h.scripted.pending).toHaveLength(0);
    });

    it("writes a typed-in ride's verdict from its summary", async () => {
      const h = await harness();
      await h.ride(RIDE, MONDAY, { source: "MANUAL", dated: true });
      await h.match(1, "confirmed");
      expect(await h.read()).toMatchObject({ blocked: "none" });
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(h.scripted.pending[0]?.facts).toMatchObject({
        ride: { recorded: "typed-in", averagePowerW: null },
        matched: { kind: "workout", comparison: { comparedBy: "whole-ride" } },
      });
      h.scripted.pending[0]?.resolve("Logged an hour, as planned.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { from: "summary", marker: { kind: "current" } },
      });
    });

    it("reads the Plan Workout's note on every write, and the ride's note only on Write again", async () => {
      const h = await harness();
      await h.ride(RIDE, MONDAY, { watts: 181 });
      await h.match(1, "confirmed");
      await h.call({
        action: "save-workout-note",
        planId: PLAN_ID,
        planWorkoutId: workoutId(1),
        note: "Legs heavy after Tuesday.",
      });
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(h.scripted.pending[0]?.facts).toMatchObject({
        matched: { noteBeforeRide: "Legs heavy after Tuesday." },
        noteAfterRide: null,
      });
      h.scripted.pending[0]?.resolve("Steady despite heavy legs.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { usedWorkoutNote: true, usedRideNote: false },
      });
      await h.saveNote("Felt better after the first rep.");
      await h.write("asks-again", { state: "kept", replies: 1 });
      expect(h.scripted.pending[1]?.facts).toMatchObject({
        matched: { noteBeforeRide: "Legs heavy after Tuesday." },
        noteAfterRide: "Felt better after the first rep.",
      });
      h.scripted.pending[1]?.resolve("Both notes read.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { usedWorkoutNote: true, usedRideNote: true, trigger: "asked" },
      });
      await h.call({
        action: "decide-ride",
        planId: PLAN_ID,
        activityId: RIDE,
        expected: { kind: "confirmed", planWorkoutId: workoutId(1) },
        decision: { kind: "extra" },
      });
      await h.write("asks-again", { state: "kept", replies: 2 });
      expect(h.scripted.pending[2]?.facts.matched).toEqual({ kind: "extra" });
    });

    function raceWorkout(structure: Record<string, unknown>): PlanWorkoutRecord {
      const name = typeof structure.name === "string" ? structure.name : "Local cycling event";
      return {
        ...planWorkout(4, MONDAY),
        name,
        structureJson: JSON.stringify({ kind: "event", ...structure, name }),
      };
    }

    async function seedRaces(h: Awaited<ReturnType<typeof harness>>) {
      await h.store.run(
        `INSERT INTO plan_revision (id,plan_id,revision_number,parent_revision_number,source_kind,source_id,snapshot_json,fingerprint,created_at_ms,device_id,hlc_physical_ms,hlc_counter)
         VALUES (?,?,1,NULL,'activation',?,?,?,1,'test-device',1,0)`,
        [
          `${"0".repeat(25)}R`,
          PLAN_ID,
          `${"0".repeat(25)}C`,
          canonicalJson({
            goal: { kind: "event", name: "Local cycling event", date: "1998-01-17" },
            supportingEvents: [
              {
                id: "spring-classic",
                name: "Spring classic",
                date: "1998-01-05",
                role: "Important",
                source: { kind: "manual" },
              },
            ],
          }),
          "f".repeat(64),
        ],
      );
    }

    async function raceRide(
      h: Awaited<ReturnType<typeof harness>>,
      options: { readonly ftpWatts?: number } = {},
    ) {
      await h.ride(RIDE, MONDAY, { watts: 181, heartRate: 140, dated: true });
      if (options.ftpWatts !== undefined) {
        await h.store.run("UPDATE session SET summary_json=? WHERE session_key=?", [
          JSON.stringify({ icu_ftp: options.ftpWatts }),
          RIDE,
        ]);
      }
      h.rideFiles.seed(
        EXTERNAL,
        { startS: reviewRideStart(MONDAY), movingS: 2_580 },
        { laps: LAPS },
      );
      await h.match(4, "confirmed");
      await landIcuStreams(h.store, EXTERNAL, streams());
      await h.write("opens", { state: "not-written", replies: 0 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      return h.scripted.pending[0];
    }

    it("sends a race's verdict its Event, the ride's length and its power in each part, with no steps or placeholder length", async () => {
      const h = await harness({ extra: [raceWorkout({ content: CONTENT })] });
      await seedRaces(h);
      await h.call({
        action: "save-workout-note",
        planId: PLAN_ID,
        planWorkoutId: workoutId(4),
        note: "Start easy, the climb comes late.",
      });
      const asked = await raceRide(h, { ftpWatts: 250 });
      expect(asked?.facts.matched).toEqual({
        kind: "race",
        race: {
          name: "Local cycling event",
          role: "goal",
          durationS: 3_540,
          power: {
            unit: "percent-of-ftp",
            parts: [
              { part: "0–20 min", averagePower: 79 },
              { part: "20 min–end", averagePower: 69 },
            ],
          },
        },
        noteBeforeRide: "Start easy, the climb comes late.",
      });
      expect(asked?.facts.week?.workouts).toEqual([
        { date: "1998-01-05", name: "Endurance 1", durationS: 3_600 },
        { date: "1998-01-05", name: "Local cycling event", durationS: null },
        { date: "1998-01-06", name: "Endurance 2", durationS: 3_600 },
        { date: "1998-01-09", name: "Endurance 3", durationS: 3_600 },
      ]);
      asked?.resolve("Raced it hard.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: {
          from: "file",
          marker: { kind: "current" },
          usedPlan: true,
          usedWorkoutNote: true,
          usedRideNote: false,
        },
      });
    });

    it("sends a Supporting Event's verdict its role, in watts when the ride has no FTP", async () => {
      const h = await harness({
        extra: [raceWorkout({ name: "Spring classic", supportingEventId: "spring-classic" })],
      });
      await seedRaces(h);
      const asked = await raceRide(h);
      expect(asked?.facts.matched).toEqual({
        kind: "race",
        race: {
          name: "Spring classic",
          role: "important",
          durationS: 3_540,
          power: {
            unit: "watts",
            parts: [
              { part: "0–20 min", averagePower: 197 },
              { part: "20 min–end", averagePower: 173 },
            ],
          },
        },
        noteBeforeRide: null,
      });
    });

    it("sends no race facts for a ride confirmed to an ordinary Plan Workout", async () => {
      const h = await harness({ content: CONTENT });
      await seedRaces(h);
      await deviceRide(h);
      await landIcuStreams(h.store, EXTERNAL, streams());
      await h.write("opens", { state: "not-written", replies: 0 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      const matched = h.scripted.pending[0]?.facts.matched;
      expect(matched).toMatchObject({ kind: "workout", comparison: { comparedBy: "laps" } });
      expect(matched).not.toHaveProperty("race");
    });

    it("holds the first write while the ride's laps are read, then writes from them", async () => {
      const h = await harness({ content: CONTENT });
      await deviceRide(h, { held: true });
      await landIcuStreams(h.store, EXTERNAL, streams());
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(await h.read()).toMatchObject({ verdict: { state: "writing" } });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(h.scripted.pending).toHaveLength(0);
      h.rideFiles.release(EXTERNAL);
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      expect(h.scripted.pending[0]?.facts.matched).toMatchObject({
        comparison: { comparedBy: "laps", ftpW: null },
      });
      h.scripted.pending[0]?.resolve("Both reps on target.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { from: "file", marker: { kind: "current" } },
      });
    });

    it("says a verdict was written before the ride's laps arrived until it is written again", async () => {
      const h = await harness({ content: CONTENT });
      await deviceRide(h, { fails: true });
      await landIcuStreams(h.store, EXTERNAL, streams());
      await h.write("opens", { state: "not-written", replies: 0 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      expect(h.scripted.pending[0]?.facts.matched).toMatchObject({
        comparison: { comparedBy: "whole-ride", because: "laps-not-read" },
      });
      h.scripted.pending[0]?.resolve("The whole ride was on time.");
      expect(await h.settle("kept")).toMatchObject({ verdict: { marker: { kind: "current" } } });
      h.rideFiles.repair(EXTERNAL);
      h.advance(11_000);
      await h.call({ action: "ride-plan-detail", activityId: RIDE, open: true });
      await vi.waitFor(async () => {
        const detail = await h.call({ action: "ride-plan-detail", activityId: RIDE, open: false });
        expect(detail).toMatchObject({ detail: { alignedBy: { kind: "laps" } } });
      });
      expect(await h.read()).toMatchObject({
        verdict: { state: "kept", marker: { kind: "laps-arrived" } },
      });
      await h.write("asks-again", { state: "kept", replies: 1 });
      expect(h.scripted.pending[1]?.facts.matched).toMatchObject({
        comparison: { comparedBy: "laps" },
      });
      h.scripted.pending[1]?.resolve("Both reps on target.");
      expect(await h.settle("kept")).toMatchObject({ verdict: { marker: { kind: "current" } } });
    });

    const SOON_MS = (reviewRideStart(MONDAY) + 3_600) * 1_000;
    const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1_000;

    async function intervalsRecord(
      h: Awaited<ReturnType<typeof harness>>,
      tag: string,
      external: string,
      activity: Record<string, unknown>,
    ) {
      const start = reviewRideStart(MONDAY);
      const artifact = tag.repeat(64);
      await h.store.run(
        "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
        [
          artifact,
          "intervals-icu",
          "activities",
          external,
          "snapshot",
          "d".repeat(64),
          `1998/${artifact}.json.gz`,
          start,
        ],
      );
      await h.store.run(
        "INSERT INTO source_record(id,workout_key,session_key,source,external_id,raw_sha256,quality_rank,payload_json,artifact_key) VALUES(?,?,?,?,?,?,?,?,?)",
        [
          `${tag.repeat(63)}e`,
          RIDE,
          RIDE,
          "intervals-icu",
          external,
          "c".repeat(64),
          1,
          canonicalJson({
            activity: { id: external, start_date_local: "1998-01-05T07:40:00", ...activity },
            concerns: {},
            dedup: { start_utc: start },
            schema_version: 1,
          }),
          artifact,
        ],
      );
    }

    it("reads a waiting gravel ride's file data straight from intervals.icu when it is checked", async () => {
      const h = await harness({ nowMs: SOON_MS });
      await h.ride(RIDE, MONDAY, { watts: 181, heartRate: 140, dated: true, type: "GravelRide" });
      await h.match(1, "confirmed");
      h.rideFiles.sendStreams(EXTERNAL, streams());
      expect(await h.read()).toMatchObject({
        blocked: "waiting-for-file",
        fileCheckedAtMs: null,
      });
      expect(await h.check()).toMatchObject({ blocked: "none", fileCheckedAtMs: SOON_MS });
      expect(h.rideFiles.streamRequests).toEqual([EXTERNAL]);
      expect(await h.write("opens", { state: "not-written", replies: 0 })).toMatchObject({
        review: { verdict: { state: "writing" }, replies: 1 },
      });
      expect(h.scripted.pending[0]?.facts.ride.recorded).toBe("file");
      h.scripted.pending[0]?.resolve("Steady on the gravel.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { from: "file", trigger: "arrived", marker: { kind: "current" } },
      });
      await h.check();
      expect(h.rideFiles.streamRequests).toEqual([EXTERNAL]);
    });

    it("keeps a ride waiting while checks in its first 3 days find nothing, then writes from its summary", async () => {
      const h = await harness({ content: CONTENT, nowMs: SOON_MS });
      await deviceRide(h);
      expect(await h.check()).toMatchObject({
        blocked: "waiting-for-file",
        fileCheckedAtMs: SOON_MS,
      });
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(h.scripted.pending).toHaveLength(0);
      h.advance(THREE_DAYS_MS);
      expect(await h.read()).toMatchObject({ blocked: "waiting-for-file" });
      expect(await h.check()).toMatchObject({
        blocked: "none",
        fileCheckedAtMs: SOON_MS + THREE_DAYS_MS,
      });
      await h.write("opens", { state: "not-written", replies: 0 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      expect(h.scripted.pending[0]?.facts).toMatchObject({
        ride: { recorded: "file", averagePowerW: 181 },
        matched: {
          comparison: { comparedBy: "whole-ride", because: "no-power-over-time" },
        },
      });
      h.scripted.pending[0]?.resolve("The whole ride was on time.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { from: "summary", trigger: "reopened", marker: { kind: "current" } },
      });
      await landIcuStreams(h.store, EXTERNAL, streams());
      expect(await h.read()).toMatchObject({
        blocked: "none",
        verdict: {
          state: "kept",
          from: "summary",
          trigger: "reopened",
          marker: { kind: "file-arrived" },
        },
      });
      await h.write("asks-again", { state: "kept", replies: 1 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(2));
      expect(h.scripted.pending[1]?.facts.matched).toMatchObject({
        comparison: { comparedBy: "laps" },
      });
      h.scripted.pending[1]?.resolve("Both reps on target.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { from: "file", trigger: "asked", marker: { kind: "current" } },
      });
    });

    it("says a ride first opened after its 3 days was first opened, though its check took time", async () => {
      const h = await harness({ content: CONTENT, nowMs: SOON_MS + THREE_DAYS_MS });
      await deviceRide(h);
      slowStreams(h, 300);
      expect(await h.check()).toMatchObject({ blocked: "none" });
      expect(h.rideFiles.streamRequests).toEqual([EXTERNAL]);
      await h.write("opens", { state: "not-written", replies: 0 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      h.scripted.pending[0]?.resolve("The whole ride was on time.");
      expect(await h.settle("kept")).toMatchObject({
        replies: 1,
        verdict: { from: "summary", trigger: "opened" },
      });
    });

    it("says the ride was last checked by the later of its own check and the last sync's capture", async () => {
      const h = await harness({ nowMs: SOON_MS });
      await deviceRide(h);
      expect(await h.check()).toMatchObject({ fileCheckedAtMs: SOON_MS });
      const captured = (at: number, id: string) =>
        h.store.run(
          `INSERT INTO training_history_coverage_commit (source, lane, authority_kind, authority_id,
            calendar_timezone, covered_oldest_date_key, covered_newest_date_key,
            committed_epoch_seconds, gap_state)
           VALUES ('intervals-icu','activities','reference-capture',?,'UTC',19971215,19980104,?,'none')`,
          [id, Math.floor(at / 1_000)],
        );
      await captured(SOON_MS - 600_000, "capture-before");
      expect(await h.read()).toMatchObject({ fileCheckedAtMs: SOON_MS });
      await captured(SOON_MS + 600_000, "capture-after");
      expect(await h.read()).toMatchObject({
        blocked: "waiting-for-file",
        fileCheckedAtMs: SOON_MS + 600_000,
      });
    });

    it("never gives up the wait when a check of intervals.icu fails", async () => {
      const warn = vi.fn();
      const h = await harness({ nowMs: SOON_MS + THREE_DAYS_MS, logger: { warn } });
      await deviceRide(h);
      h.rideFiles.failStreams(EXTERNAL, true);
      expect(await h.check()).toMatchObject({
        blocked: "waiting-for-file",
        fileCheckedAtMs: null,
      });
      expect(warn).toHaveBeenCalledWith("ride_streams_not_read");
      h.rideFiles.failStreams(EXTERNAL, false);
      expect(await h.check()).toMatchObject({ blocked: "none" });
    });

    it("says a verdict was written once the ride's file arrived when the athlete opened it while it waited", async () => {
      const h = await harness({ nowMs: SOON_MS });
      await deviceRide(h);
      await h.check();
      h.advance(60_000);
      await landIcuStreams(h.store, EXTERNAL, streams());
      await h.write("opens", { state: "not-written", replies: 0 });
      h.scripted.pending[0]?.resolve("Steady once the file came in.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { from: "file", trigger: "arrived" },
      });
    });

    it("treats a verdict kept before its source was stored as read from the file without laps", async () => {
      const h = await harness({ content: CONTENT });
      await deviceRide(h, { fails: true });
      await landIcuStreams(h.store, EXTERNAL, streams());
      await h.write("opens", { state: "not-written", replies: 0 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      h.scripted.pending[0]?.resolve("The whole ride was on time.");
      await h.settle("kept");
      await h.store.run(
        "UPDATE activity_review SET verdict_from=NULL, verdict_used_workout_note=NULL WHERE activity_id=?",
        [RIDE],
      );
      h.rideFiles.repair(EXTERNAL);
      h.advance(11_000);
      await h.call({ action: "ride-plan-detail", activityId: RIDE, open: true });
      await vi.waitFor(async () => {
        const detail = await h.call({ action: "ride-plan-detail", activityId: RIDE, open: false });
        expect(detail).toMatchObject({ detail: { alignedBy: { kind: "laps" } } });
      });
      expect(await h.read()).toMatchObject({
        verdict: { state: "kept", from: "file", marker: { kind: "laps-arrived" } },
      });
    });

    it("treats a verdict kept before its source was stored on a ride with no file data as read from its summary", async () => {
      const h = await harness({ content: CONTENT, nowMs: SOON_MS + THREE_DAYS_MS });
      await deviceRide(h);
      expect(await h.check()).toMatchObject({ blocked: "none" });
      await h.write("opens", { state: "not-written", replies: 0 });
      await vi.waitFor(() => expect(h.scripted.pending).toHaveLength(1));
      h.scripted.pending[0]?.resolve("The whole ride was on time.");
      await h.settle("kept");
      await h.store.run(
        "UPDATE activity_review SET verdict_from=NULL, verdict_used_workout_note=NULL WHERE activity_id=?",
        [RIDE],
      );
      expect(await h.read()).toMatchObject({
        blocked: "none",
        verdict: { state: "kept", from: "summary", marker: { kind: "current" } },
      });
    });

    it("treats a typed-in ride's verdict kept before its source was stored as read from its summary", async () => {
      const h = await harness();
      await h.ride(RIDE, MONDAY, { source: "MANUAL", dated: true });
      await h.match(1, "confirmed");
      await h.write("opens", { state: "not-written", replies: 0 });
      h.scripted.pending[0]?.resolve("Logged an hour, as planned.");
      await h.settle("kept");
      await h.store.run("UPDATE activity_review SET verdict_from=NULL WHERE activity_id=?", [RIDE]);
      expect(await h.read()).toMatchObject({
        verdict: { state: "kept", from: "summary", marker: { kind: "current" } },
      });
    });

    it("marks a typed-in ride's verdict once a record with its file joins the ride, and writes it again from the file", async () => {
      const h = await harness();
      await h.ride(RIDE, MONDAY, { source: "MANUAL", dated: true, watts: 185 });
      await h.match(1, "confirmed");
      await h.write("opens", { state: "not-written", replies: 0 });
      h.scripted.pending[0]?.resolve("Logged an hour, as planned.");
      await h.settle("kept");
      await intervalsRecord(h, "b", "i900002", {
        type: "Ride",
        source: "GARMIN_CONNECT",
        average_watts: 190,
      });
      await landIcuStreams(h.store, "i900002", streams());
      expect(await h.read()).toMatchObject({
        blocked: "none",
        verdict: { state: "kept", from: "summary", marker: { kind: "file-arrived" } },
      });
      await h.write("asks-again", { state: "kept", replies: 1 });
      expect(h.scripted.pending[1]?.facts.ride.recorded).toBe("file");
      h.scripted.pending[1]?.resolve("Read from the file now.");
      expect(await h.settle("kept")).toMatchObject({
        verdict: { from: "file", marker: { kind: "current" } },
      });
    });

    it("reads a ride from the athlete's own imported file before a typed-in record of it", async () => {
      const h = await harness();
      await h.ride(RIDE, MONDAY, { source: "MANUAL", dated: true, watts: 181 });
      await h.match(1, "confirmed");
      const start = reviewRideStart(MONDAY);
      const { time, watts } = streams();
      const channels: readonly (readonly [string, "time" | "value", readonly number[]])[] = [
        ["time", "time", time.map((at) => start + at)],
        ["power", "value", watts],
      ];
      for (const [index, [channel, kind, values]] of channels.entries()) {
        const encoded = encodeStream(kind, [...values]);
        await h.store.run(
          "INSERT INTO stream (stream_key, session_key, channel, encoding, sample_rate, n, data) VALUES (?, ?, ?, ?, NULL, ?, ?)",
          [`${index}`.padStart(64, "b"), RIDE, channel, encoded.encoding, encoded.n, encoded.data],
        );
      }
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(h.scripted.pending[0]?.facts.ride.recorded).toBe("file");
      h.scripted.pending[0]?.resolve("Read from the athlete's own file.");
      expect(await h.settle("kept")).toMatchObject({ verdict: { from: "file" } });
    });

    it("counts no reply for a write the app quit while it waited for the ride's laps", async () => {
      const h = await harness({ content: CONTENT });
      await deviceRide(h, { held: true });
      await landIcuStreams(h.store, EXTERNAL, streams());
      await h.write("opens", { state: "not-written", replies: 0 });
      expect(await h.read()).toMatchObject({ verdict: { state: "writing" } });
      h.restart();
      h.advance(VERDICT_LEASE_MS);
      expect(await h.read()).toMatchObject({ verdict: { state: "not-written" }, replies: 0 });
      expect(h.scripted.pending).toHaveLength(0);
      expect(await h.write("opens", { state: "not-written", replies: 0 })).toMatchObject({
        review: { verdict: { state: "writing" } },
      });
    });
  });
});

describe("how a no-Plan ride's coach replies add up", () => {
  async function noPlanRide() {
    const h = await harness({ plan: false });
    await h.ride(RIDE, MONDAY, { heartRate: 152 });
    return h;
  }

  it("spends nothing on later opens after the model failed, until Write again", async () => {
    const h = await noPlanRide();
    await h.write("opens", { state: "not-written", replies: 0 });
    h.scripted.pending[0]?.reject(new Error("provider down"));
    await h.settle("failed");
    for (let open = 0; open < 3; open += 1) {
      expect(await h.write("opens", { state: "failed", replies: 1 })).toMatchObject({
        review: { verdict: { state: "failed", failedBy: "model" }, replies: 1 },
      });
    }
    expect(h.scripted.pending).toHaveLength(1);
    await h.write("asks-again", { state: "failed", replies: 1 });
    h.scripted.pending[1]?.resolve("Heart rate only, and steady.");
    expect(await h.settle("kept")).toMatchObject({ verdict: { trigger: "asked" }, replies: 2 });
  });

  it("spends nothing on later opens after the model ran out of time", async () => {
    const h = await noPlanRide();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await h.write("opens", { state: "not-written", replies: 0 });
      vi.advanceTimersByTime(VERDICT_JOB_MS);
    } finally {
      vi.useRealTimers();
    }
    expect(await h.settle("failed")).toMatchObject({
      verdict: { state: "failed", failedBy: "model" },
      replies: 1,
    });
    for (let open = 0; open < 3; open += 1) {
      h.advance(VERDICT_LEASE_MS);
      await h.write("opens", { state: "failed", replies: 1 });
    }
    h.scripted.pending[0]?.resolve("Too late to count.");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await h.read()).toMatchObject({ verdict: { state: "failed" }, replies: 1 });
    expect(h.scripted.pending).toHaveLength(1);
  });

  it("spends nothing when the page reads, checks or opens the ride again while the coach writes", async () => {
    const h = await noPlanRide();
    await h.write("opens", { state: "not-written", replies: 0 });
    for (let again = 0; again < 3; again += 1) {
      await h.read();
      await h.check();
      expect(await h.write("opens", { state: "writing", replies: 1 })).toMatchObject({
        review: { verdict: { state: "writing" }, replies: 1 },
      });
      expect(await h.write("opens", { state: "not-written", replies: 0 })).toEqual({
        status: "refused",
        reason: "review-changed",
      });
    }
    h.scripted.pending[0]?.resolve("Written once.");
    expect(await h.settle("kept")).toMatchObject({ replies: 1 });
    for (let open = 0; open < 3; open += 1) {
      await h.write("opens", { state: "kept", replies: 1 });
    }
    expect(await h.read()).toMatchObject({ verdict: { state: "kept" }, replies: 1 });
    expect(h.scripted.pending).toHaveLength(1);
  });

  it("reaches 4 replies with no Write again when the app quits mid-write three times", async () => {
    const h = await noPlanRide();
    await h.write("opens", { state: "not-written", replies: 0 });
    for (let quit = 1; quit <= 3; quit += 1) {
      h.restart();
      h.advance(VERDICT_LEASE_MS);
      expect(await h.read()).toMatchObject({
        verdict: { state: "failed", failedBy: "interrupted" },
        replies: quit,
      });
      await h.write("opens", { state: "failed", replies: quit });
    }
    expect(h.scripted.pending).toHaveLength(4);
    h.scripted.pending[3]?.resolve("Written on the fourth open.");
    expect(await h.settle("kept")).toMatchObject({ verdict: { trigger: "opened" }, replies: 4 });
  });

  it("writes again on the next open when the finished verdict could not be saved", async () => {
    const warn = vi.fn();
    const h = await harness({ plan: false, logger: { warn } });
    await h.ride(RIDE, MONDAY, { heartRate: 152 });
    await h.write("opens", { state: "not-written", replies: 0 });
    h.failNextTransaction();
    h.scripted.pending[0]?.resolve("Written but never saved.");
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("ride_verdict_not_saved"));
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" }, replies: 1 });
    h.advance(VERDICT_LEASE_MS);
    expect(await h.read()).toMatchObject({
      verdict: { state: "failed", failedBy: "interrupted" },
      replies: 1,
    });
    await h.write("opens", { state: "failed", replies: 1 });
    expect(h.scripted.pending).toHaveLength(2);
    expect(await h.read()).toMatchObject({ verdict: { state: "writing" }, replies: 2 });
  });

  it("counts every attempt in the ride's replies, failed ones too", async () => {
    const h = await noPlanRide();
    await h.write("opens", { state: "not-written", replies: 0 });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      h.scripted.pending[attempt]?.reject(new Error("provider down"));
      await h.settle("failed");
      await h.write("asks-again", { state: "failed", replies: attempt + 1 });
    }
    h.scripted.pending[3]?.resolve("Fourth try.");
    expect(await h.settle("kept")).toMatchObject({ verdict: { trigger: "asked" }, replies: 4 });
  });
});
