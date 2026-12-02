import type { PlanCalendarRidePlanDetailRead } from "@enduragent/coach-contract";
import { ridePlanDetail, type RideLap, type RidePlanDetail } from "@enduragent/engine/calendar";
import {
  CanonicalActivityReadError,
  createCanonicalActivityReader,
  type SqlStore,
} from "@enduragent/kernel/store";
import { z } from "zod";
import { intervalsActivityField } from "./intervals-activity-field.js";
import { readRideData, type IntervalsRecord, type RideData } from "./plan-calendar-ride-data.js";
import { contentOf } from "./plan-calendar-read.js";
import { readRideInPlan, type RideInPlan, type RideReadDeps } from "./plan-calendar-rides.js";
import { raceRoleOf, readPlanRaces } from "./plan-races.js";
import type { RideFileLaps, RideFileLapsRead, RideFileRide } from "./ride-file-laps.js";

export interface RidePlanDetailDeps extends RideReadDeps {
  readonly laps: RideFileLaps;
}

const NOT_NEEDED: RideFileLapsRead = {
  laps: { kind: "read", laps: [], readAtMs: null },
  download: null,
};

const TYPED_IN: RideFileLapsRead = { laps: { kind: "no-file", readAtMs: null }, download: null };

const ZoneSecondsSchema = z.array(z.number().nonnegative());

async function readable<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof CanonicalActivityReadError) return undefined;
    throw error;
  }
}

async function lapsOf(store: SqlStore, activityId: string, rideStartS: number): Promise<RideLap[]> {
  const activity = await readable(() =>
    createCanonicalActivityReader(store).getActivity({ id: activityId }),
  );
  if (activity === undefined) return [];
  const laps: RideLap[] = [];
  for (const lap of activity.laps) {
    if (lap.startEpochSeconds === null || lap.elapsedSeconds === null) return [];
    laps.push({
      startS: Math.max(0, Math.round(lap.startEpochSeconds - rideStartS)),
      elapsedS: Math.round(lap.elapsedSeconds),
      timerS: Math.round(lap.timerSeconds ?? lap.elapsedSeconds),
    });
  }
  return laps;
}

async function heartRateZoneSeconds(
  store: SqlStore,
  activityId: string,
): Promise<readonly number[] | null> {
  const row = await store.get(
    `SELECT ${intervalsActivityField("s.session_key", "icu_hr_zone_times", "array")} AS zones
FROM session s WHERE s.session_key=?`,
    [activityId],
  );
  if (typeof row?.zones !== "string") return null;
  const zones = ZoneSecondsSchema.safeParse(JSON.parse(row.zones));
  return zones.success ? zones.data : null;
}

export async function ownFitLaps(store: SqlStore, activityId: string): Promise<boolean> {
  const row = await store.get(
    `SELECT 1 AS own
FROM session s
JOIN ingest_cluster_state c ON c.workout_key = s.workout_key
JOIN json_each(c.cluster_report_json, '$.canonical_sources') AS source
WHERE s.session_key = ?
  AND json_extract(source.value, '$.concern') = s.session_seq || ':lap[]'
  AND json_extract(source.value, '$.rank') = 400
  AND json_extract(source.value, '$.candidate_id') GLOB 'fit:*'
  AND NOT EXISTS (
    SELECT 1 FROM source_artifact a
    WHERE a.source = 'intervals-icu' AND a.lane = 'bulk-fit'
      AND a.archive_address = substr(json_extract(source.value, '$.candidate_id'), 5, 64)
  )
LIMIT 1`,
    [activityId],
  );
  return row !== undefined;
}

async function lapsOfRide(
  deps: RidePlanDetailDeps,
  activityId: string,
  rideStartS: number,
  record: IntervalsRecord | undefined,
  open: boolean,
): Promise<RideFileLapsRead> {
  if (record !== undefined && !(await ownFitLaps(deps.store, activityId))) {
    if (record.typedIn) return TYPED_IN;
    return deps.laps.read({ activityId, providerActivityId: record.id, startS: rideStartS }, open);
  }
  return {
    laps: { kind: "read", laps: await lapsOf(deps.store, activityId, rideStartS), readAtMs: null },
    download: null,
  };
}

export interface RideDetailRead {
  readonly data: RideData;
  readonly detail: RidePlanDetail | null;
  readonly download: RideFileRide | null;
}

export async function rideDetailOf(
  deps: RidePlanDetailDeps,
  read: RideInPlan,
  open: boolean,
): Promise<RideDetailRead> {
  const ride = read.ride;
  const confirmed = read.confirmed;
  const data = await readRideData(
    deps.store,
    ride.activityId,
    confirmed?.record.providerActivityId ?? null,
  );
  if (confirmed === null) return { data, detail: null, download: null };
  const rideStartS = ride.startEpochSeconds;
  const content = contentOf(confirmed.workout.structureJson).content;
  const laps =
    content === undefined
      ? NOT_NEEDED
      : await lapsOfRide(deps, ride.activityId, rideStartS, data.records[0], open);
  return {
    data,
    download: laps.download,
    detail: ridePlanDetail({
      planWorkoutId: confirmed.workout.id,
      plannedS: confirmed.workout.durationS,
      race: raceRoleOf(confirmed.workout, await readPlanRaces(deps.store, confirmed.record.planId)),
      content,
      ftpWatts: ride.ftp.kind === "known" ? ride.ftp.watts : null,
      ride: { seconds: ride.durationS, load: ride.load, averagePowerW: ride.averagePowerW },
      laps: laps.laps,
      samples: data.samples(rideStartS),
      heartRateZoneSeconds: await heartRateZoneSeconds(deps.store, ride.activityId),
    }),
  };
}

export async function readRidePlanDetail(
  deps: RidePlanDetailDeps,
  activityId: string,
  open: boolean,
): Promise<PlanCalendarRidePlanDetailRead> {
  let download: RideFileRide | null = null;
  try {
    return await deps.store.transaction(async () => {
      const read = await readRideInPlan(deps, activityId);
      const shown = read === undefined ? null : await rideDetailOf(deps, read, open);
      download = shown?.download ?? null;
      return {
        status: "ride-plan-detail",
        activityId,
        detail: shown?.detail ?? { kind: "not-confirmed" },
      };
    });
  } finally {
    deps.laps.start(download);
  }
}
