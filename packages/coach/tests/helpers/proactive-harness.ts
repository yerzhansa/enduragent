import { onTestFinished, vi } from "vitest";
import type {
  MorningCheckWriterFacts,
  WeekReviewWriterFacts,
} from "@enduragent/engine/coach-text-writer";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import { encodeIcuCopy } from "@enduragent/engine/calendar";
import {
  createPlanCalendarMirrorRepository,
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { recordSuccessfulIntervalsSync } from "../../../../apps/desktop/tests/helpers/intervals-sync.js";
import { createCoachCards } from "../../src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../../src/coach-timeline/sqlite-conversation-store.js";
import { dateKeyOfMsIn } from "../../src/plan-calendar-operations.js";
import { createProactiveCards } from "../../src/proactive-cards/wiring.js";
import { seedReviewRide } from "./review-ride.js";

export const PLAN_ID = `${"0".repeat(25)}P`;
export const MONDAY = 19980309;
const TIMEZONE = "UTC";

export function workoutId(index: number): string {
  return `${"0".repeat(24)}${String(10 + index)}`;
}

export function rideKey(index: number): string {
  return String(index).repeat(64);
}

export function at(day: number, time: string): number {
  const text = String(day);
  return Date.parse(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T${time}:00Z`);
}

export function planWorkout(
  index: number,
  dateKey: number,
  name = `Endurance ${index}`,
  durationS = 3_600,
): PlanWorkoutRecord {
  return {
    id: workoutId(index),
    planId: PLAN_ID,
    dateKey,
    sport: "Ride",
    name,
    durationS,
    structureJson: "{}",
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
}

type MorningWriter = (facts: MorningCheckWriterFacts, signal: AbortSignal) => Promise<string>;
type WeekWriter = (facts: WeekReviewWriterFacts, signal: AbortSignal) => Promise<string>;

export async function proactiveHarness(
  options: {
    readonly startsAt: number;
    readonly workouts?: readonly PlanWorkoutRecord[];
    readonly plan?: boolean;
    readonly weekWriter?: WeekWriter;
    readonly writerAvailable?: boolean;
    readonly clockStepMs?: number;
  } = { startsAt: at(MONDAY, "06:00") },
) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  let now = options.startsAt;
  const ticking = (): number => {
    const read = now;
    now += options.clockStepMs ?? 0;
    return read;
  };
  let rejected = false;
  const conversation = await SqliteConversationStore.open({
    repository: createCoachTimelineRepository(store),
    compaction: new ConversationCompactionScheduler({
      localDay: () => "1998-03-09",
      onError: () => undefined,
    }),
    timezone: () => TIMEZONE,
    now: () => now,
  });
  const cards = createCoachCards({ conversation, store, timezone: () => TIMEZONE, now: () => now });
  const writeMorningCheck = vi.fn<MorningWriter>(async () => "Ride it, all in Zone 2.");
  const writeWeekReview = vi.fn<WeekWriter>(
    options.weekWriter ?? (async () => "A solid week. Saturday's long ride matters most next."),
  );
  const dateKeyOfMs = dateKeyOfMsIn(() => TIMEZONE);
  let sequence = 700;
  const proactive = createProactiveCards({
    store,
    cards,
    identity: {
      deviceId: async () => "proactive-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: now, counter: ++sequence }),
    },
    coachText: {
      available: () => options.writerAvailable ?? true,
      writeMorningCheck,
      writeWeekReview,
    },
    todayDateKey: () => dateKeyOfMs(now),
    dateKeyOfMs,
    now: ticking,
    timezone: () => TIMEZONE,
    credentialRejected: () => rejected,
    rideDebriefs: { afterSync: async () => undefined, postKept: async () => undefined },
    enabled: true,
    closing: () => false,
    scheduler: {
      nowEpochMs: () => now,
      setTimeout: (() => ({ unref: () => undefined })) as unknown as typeof setTimeout,
      clearTimeout: () => undefined,
    },
  });
  onTestFinished(async () => {
    await proactive.close();
    await store.close();
  });
  if (options.plan !== false) {
    await createPlanRepository(store).replace(
      {
        id: PLAN_ID,
        originId: null,
        name: "Synthetic spring build",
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
      [...(options.workouts ?? [])],
    );
    await store.run(
      `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
       VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
      [PLAN_ID],
    );
  }
  const run = async (sync: () => Promise<boolean>) => {
    proactive.start();
    await proactive
      .afterSync(sync, (good) => good)()
      .catch(() => undefined);
    await proactive.settled();
  };
  return {
    store,
    cards,
    proactive,
    writeMorningCheck,
    writeWeekReview,
    setNow(ms: number) {
      now = ms;
    },
    rejectSignIn(value: boolean) {
      rejected = value;
    },
    async goodSync(atMs = now) {
      now = atMs;
      await run(async () => {
        await recordSuccessfulIntervalsSync(store, atMs);
        return true;
      });
    },
    async failedSync(atMs = now, how: "resolves" | "throws" = "resolves") {
      now = atMs;
      await run(async () => {
        if (how === "throws") throw new Error("intervals.icu did not answer");
        return false;
      });
    },
    recordSync: (atMs: number) => recordSuccessfulIntervalsSync(store, atMs),
    ride: (index: number, dateKey: number) =>
      seedReviewRide(store, rideKey(index), dateKey, { watts: 181, heartRate: 142 }),
    confirm: (index: number, planWorkoutIndex: number, rideDateKey: number) =>
      createPlanWorkoutMatchRepository(store).observe({
        id: `${"0".repeat(24)}M${index}`,
        planId: PLAN_ID,
        planWorkoutId: workoutId(planWorkoutIndex),
        activityId: rideKey(index),
        providerActivityId: null,
        providerEventId: null,
        source: "heuristic",
        decision: "confirmed",
        activityDateKey: rideDateKey,
        activitySport: "cycling",
        activityDurationS: 3_540,
        observedAtMs: 1,
        decidedAtMs: 1,
        deviceId: "test-device",
        hlcPhysicalMs: 1,
        hlcCounter: 0,
      }),
    removeByYou: (planWorkoutIndex: number, dateKey: number) =>
      createPlanCalendarMirrorRepository(store).writeCopy({
        planId: PLAN_ID,
        planWorkoutId: workoutId(planWorkoutIndex),
        dateKey,
        stateKind: "removed-by-you",
        stateJson: encodeIcuCopy({ kind: "removed-by-you" }),
        lastWrite: { kind: "none" },
        updatedAtMs: 1,
      }),
    async wellness(
      dateKey: number,
      morning: { readonly fitness: number; readonly fatigue: number; readonly hrv?: number },
    ) {
      await store.run(
        `INSERT INTO wellness (id, date_key, provenance, source, resting_hr, hrv, sleep_s, fields_json)
         VALUES (?, ?, 'sync', 'intervals-icu', 50, ?, 25200, ?)`,
        [
          `wellness-${dateKey}`,
          dateKey,
          morning.hrv ?? 60,
          JSON.stringify({
            source: "intervals-icu",
            load: { fitness: morning.fitness, fatigue: morning.fatigue },
          }),
        ],
      );
    },
    async entries(): Promise<{ id: string; kind: string; card: Record<string, unknown> }[]> {
      const rows = await store.all(
        "SELECT id, kind, display_json FROM coach_timeline_entry WHERE kind IN ('card','card-resolved') ORDER BY seq",
      );
      return rows.map((row) => {
        const record = JSON.parse(String(row.display_json)) as {
          card?: Record<string, unknown>;
          resolution?: Record<string, unknown>;
        };
        return {
          id: String(row.id),
          kind: String(row.kind),
          card: record.card ?? record.resolution ?? {},
        };
      });
    },
    async modelLine(id: string): Promise<string> {
      const row = await store.get("SELECT model_json FROM coach_timeline_entry WHERE id=?", [id]);
      return (JSON.parse(String(row?.model_json)) as { content: string }[])[0]?.content ?? "";
    },
  };
}

export type ProactiveHarness = Awaited<ReturnType<typeof proactiveHarness>>;
