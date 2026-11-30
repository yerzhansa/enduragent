import type { PlanCalendarRidePlanDetailRead } from "@enduragent/coach-contract";
import { ridePlanDetail, type RideLap, type RideSample } from "@enduragent/engine/calendar";
import {
  CanonicalActivityReadError,
  createCanonicalActivityReader,
  type SqlStore,
} from "@enduragent/kernel/store";
import { z } from "zod";
import { readIcuStreams } from "./icu-streams.js";
import { contentOf } from "./plan-calendar-read.js";
import { readRideInPlan, type RideReadDeps } from "./plan-calendar-rides.js";
import { raceRoleOf, readPlanRaces } from "./plan-races.js";
import type { RideFileLaps, RideFileLapsRead, RideFileRide } from "./ride-file-laps.js";

export interface RidePlanDetailDeps extends RideReadDeps {
  readonly laps: RideFileLaps;
}

interface IntervalsRecord {
  readonly id: string;
  readonly startS: number;
  readonly typedIn: boolean;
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

function samplesFrom(
  offsets: readonly (number | null)[],
  power: readonly (number | null)[],
  heartRate: readonly (number | null)[],
): RideSample[] {
  const samples: RideSample[] = [];
  for (const [index, offsetS] of offsets.entries()) {
    if (offsetS === null || !Number.isFinite(offsetS)) continue;
    samples.push({ offsetS, power: power[index] ?? null, heartRate: heartRate[index] ?? null });
  }
  return samples.sort((left, right) => left.offsetS - right.offsetS);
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

async function fileSamples(
  store: SqlStore,
  activityId: string,
  rideStartS: number,
): Promise<RideSample[] | null> {
  const streams = await readable(() =>
    createCanonicalActivityReader(store).getStreams({
      id: activityId,
      channels: ["time", "power", "heart_rate"],
    }),
  );
  const time = streams?.channels.time;
  const power = streams?.channels.power ?? [];
  const heartRate = streams?.channels.heart_rate ?? [];
  if (time === undefined || [...power, ...heartRate].every((value) => value === null)) return null;
  return samplesFrom(
    time.map((at) => (at === null ? null : at - rideStartS)),
    power,
    heartRate,
  );
}

async function intervalsRecords(
  store: SqlStore,
  activityId: string,
  providerActivityId: string | null,
): Promise<IntervalsRecord[]> {
  const rows = await store.all(
    `SELECT external_id, json_extract(payload_json, '$.dedup.start_utc') AS start_utc,
  json_extract(payload_json, '$.activity.source') AS activity_source
FROM source_record WHERE session_key=? AND source='intervals-icu' ORDER BY external_id`,
    [activityId],
  );
  const records = rows.flatMap((row) =>
    typeof row.external_id === "string" && typeof row.start_utc === "number"
      ? [{ id: row.external_id, startS: row.start_utc, typedIn: row.activity_source === "MANUAL" }]
      : [],
  );
  return [
    ...records.filter((record) => record.id === providerActivityId),
    ...records.filter((record) => record.id !== providerActivityId),
  ];
}

async function intervalsSamples(
  store: SqlStore,
  rideStartS: number,
  ordered: readonly IntervalsRecord[],
): Promise<RideSample[] | null> {
  const found = await readIcuStreams(store, new Set(ordered.map((record) => record.id)));
  const withStreams = ordered.flatMap((record) => {
    const streams = found.get(record.id);
    return streams === undefined ? [] : [{ startS: record.startS, streams }];
  });
  const chosen =
    withStreams.find(({ streams }) => (streams.watts ?? []).some((watts) => watts !== null)) ??
    withStreams[0];
  if (chosen === undefined) return null;
  const shiftS = chosen.startS - rideStartS;
  return samplesFrom(
    chosen.streams.time.map((at) => (at === null ? null : at + shiftS)),
    chosen.streams.watts ?? [],
    chosen.streams.heartrate ?? [],
  );
}

async function heartRateZoneSeconds(
  store: SqlStore,
  activityId: string,
): Promise<readonly number[] | null> {
  const row = await store.get(
    `SELECT json_extract(summary_json, '$.icu_hr_zone_times') AS zones FROM session
WHERE session_key=? AND json_valid(summary_json)`,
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

export async function readRidePlanDetail(
  deps: RidePlanDetailDeps,
  activityId: string,
  open: boolean,
): Promise<PlanCalendarRidePlanDetailRead> {
  let download: RideFileRide | null = null;
  try {
    return await deps.store.transaction(async () => {
      const read = await readRideInPlan(deps, activityId);
      const confirmed = read?.confirmed ?? null;
      if (read === undefined || confirmed === null) {
        return { status: "ride-plan-detail", activityId, detail: { kind: "not-confirmed" } };
      }
      const ride = read.ride;
      const rideStartS = ride.startEpochSeconds;
      const content = contentOf(confirmed.workout.structureJson).content;
      const records = await intervalsRecords(
        deps.store,
        activityId,
        confirmed.record.providerActivityId,
      );
      const laps =
        content === undefined
          ? NOT_NEEDED
          : await lapsOfRide(deps, activityId, rideStartS, records[0], open);
      download = laps.download;
      return {
        status: "ride-plan-detail",
        activityId,
        detail: ridePlanDetail({
          planWorkoutId: confirmed.workout.id,
          plannedS: confirmed.workout.durationS,
          race: raceRoleOf(
            confirmed.workout,
            await readPlanRaces(deps.store, confirmed.record.planId),
          ),
          content,
          ftpWatts: ride.ftp.kind === "known" ? ride.ftp.watts : null,
          ride: { seconds: ride.durationS, load: ride.load, averagePowerW: ride.averagePowerW },
          laps: laps.laps,
          samples:
            (await fileSamples(deps.store, activityId, rideStartS)) ??
            (await intervalsSamples(deps.store, rideStartS, records)),
          heartRateZoneSeconds: await heartRateZoneSeconds(deps.store, activityId),
        }),
      };
    });
  } finally {
    deps.laps.start(download);
  }
}
