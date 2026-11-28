import type { PlanCalendarRidePlanDetailRead } from "@enduragent/coach-contract";
import { ridePlanDetail, type RideLap, type RideSample } from "@enduragent/engine/calendar";
import {
  CanonicalActivityReadError,
  createCanonicalActivityReader,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { z } from "zod";
import { readIcuStreams } from "./icu-streams.js";
import type { RideFtpReader } from "./one-ftp-rides.js";
import { contentOf } from "./plan-calendar-read.js";
import { readRideInPlan } from "./plan-calendar-rides.js";

export interface RidePlanDetailDeps {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly todayDateKey: () => number;
  readonly rideFtp: RideFtpReader;
}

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

async function intervalsSamples(
  store: SqlStore,
  activityId: string,
  rideStartS: number,
  providerActivityId: string | null,
): Promise<RideSample[] | null> {
  const rows = await store.all(
    `SELECT external_id, json_extract(payload_json, '$.dedup.start_utc') AS start_utc
FROM source_record WHERE session_key=? AND source='intervals-icu' ORDER BY external_id`,
    [activityId],
  );
  const records = rows.flatMap((row) =>
    typeof row.external_id === "string" && typeof row.start_utc === "number"
      ? [{ id: row.external_id, startS: row.start_utc }]
      : [],
  );
  const ordered = [
    ...records.filter((record) => record.id === providerActivityId),
    ...records.filter((record) => record.id !== providerActivityId),
  ];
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

export function readRidePlanDetail(
  deps: RidePlanDetailDeps,
  activityId: string,
): Promise<PlanCalendarRidePlanDetailRead> {
  return deps.store.transaction(async () => {
    const read = await readRideInPlan(deps.store, deps.todayDateKey(), activityId, deps.rideFtp);
    const confirmed = read?.confirmed ?? null;
    if (read === undefined || confirmed === null) {
      return { status: "ride-plan-detail", activityId, detail: { kind: "not-confirmed" } };
    }
    const ride = read.ride;
    const rideStartS = ride.startEpochSeconds;
    return {
      status: "ride-plan-detail",
      activityId,
      detail: ridePlanDetail({
        planWorkoutId: confirmed.workout.id,
        plannedS: confirmed.workout.durationS,
        content: contentOf(confirmed.workout.structureJson).content,
        ftpWatts: ride.ftp.kind === "known" ? ride.ftp.watts : null,
        ride: { seconds: ride.durationS, load: ride.load, averagePowerW: ride.averagePowerW },
        laps: await lapsOf(deps.store, activityId, rideStartS),
        samples:
          (await fileSamples(deps.store, activityId, rideStartS)) ??
          (await intervalsSamples(
            deps.store,
            activityId,
            rideStartS,
            confirmed.record.providerActivityId,
          )),
        heartRateZoneSeconds: await heartRateZoneSeconds(deps.store, activityId),
      }),
    };
  });
}
