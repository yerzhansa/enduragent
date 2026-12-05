import { canonicalJson } from "@enduragent/kernel/archive";
import { createPlanRepository, type PlanWorkoutRecord } from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";

const PLAN_ID = `${"0".repeat(25)}P`;

type Store = Pick<SqlStore, "run">;

function isoDay(dateKey: number): string {
  const day = String(dateKey);
  return `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
}

export async function seedSession(
  store: Store,
  key: string,
  dateKey: number,
  load: number | null,
  sport = "cycling",
): Promise<void> {
  const start = Date.parse(`${isoDay(dateKey)}T08:00:00Z`) / 1000;
  await store.run(
    "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 0, NULL, ?)",
    [key, start, key],
  );
  await store.run(
    `INSERT INTO session (session_key, workout_key, session_seq, sport, start_utc, tz_offset_s,
      local_date_key, moving_s, distance_m, is_transition)
     VALUES (?, ?, 0, ?, ?, 0, ?, 3900, 32000, 0)`,
    [key, key, sport, start, dateKey],
  );
  if (load === null) return;
  const artifact = `${key.slice(0, 63)}f`;
  const externalId = `i${key.slice(0, 6)}${dateKey}`;
  await store.run(
    "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
    [
      artifact,
      "intervals-icu",
      "activities",
      externalId,
      "snapshot",
      "d".repeat(64),
      `1998/${artifact}.json.gz`,
      start,
    ],
  );
  await store.run(
    "INSERT INTO source_record(id,workout_key,session_key,source,external_id,raw_sha256,quality_rank,payload_json,artifact_key) VALUES(?,?,?,?,?,?,?,?,?)",
    [
      `${key.slice(0, 63)}e`,
      key,
      key,
      "intervals-icu",
      externalId,
      "c".repeat(64),
      1,
      canonicalJson({
        activity: {
          id: externalId,
          name: "Synthetic tempo",
          icu_training_load: load,
          start_date_local: `${isoDay(dateKey)}T08:00:00`,
          type: "Ride",
        },
        concerns: {},
        dedup: {},
        schema_version: 1,
      }),
      artifact,
    ],
  );
}

export function planWorkout(index: number, dateKey: number): PlanWorkoutRecord {
  return {
    id: `${"0".repeat(24)}${String(10 + index)}`,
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

export async function seedActivePlan(
  store: SqlStore & Pick<MigratorStore, "transaction">,
  workouts: readonly PlanWorkoutRecord[],
): Promise<void> {
  await createPlanRepository(store).replace(
    {
      id: PLAN_ID,
      originId: null,
      name: "Synthetic base",
      primaryGoal: "Ride longer",
      startDateKey: 19_980_223,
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
    [...workouts],
  );
  await store.run(
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
    [PLAN_ID],
  );
}
