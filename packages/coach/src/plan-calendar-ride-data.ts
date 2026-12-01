import type { RideSample } from "@enduragent/engine/calendar";
import { createRideStreamCheckRepository, type RideStreamCheck } from "@enduragent/kernel/planning";
import {
  CanonicalActivityReadError,
  createCanonicalActivityReader,
  type SqlStore,
} from "@enduragent/kernel/store";
import { readIcuStreams, type IcuStreams } from "./icu-streams.js";
import { RIDE_FILE_WAIT_MS } from "./ride-file-streams.js";

export interface IntervalsRecord {
  readonly id: string;
  readonly startS: number;
  readonly typedIn: boolean;
}

interface Channels {
  readonly time: readonly (number | null)[];
  readonly power: readonly (number | null)[];
  readonly heartRate: readonly (number | null)[];
}

export type RideFile = "typed-in" | "waiting" | "summary-only" | "arrived";

export interface RideData {
  readonly records: readonly IntervalsRecord[];
  readonly file: RideFile;
  readonly streams: boolean;
  readonly check: RideStreamCheck | null;
  readonly waitEndsAtMs: number | null;
  readonly checkedAtMs: number | null;
  readonly samples: (rideStartS: number) => RideSample[] | null;
}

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

async function fileChannels(store: SqlStore, activityId: string): Promise<Channels | null> {
  const streams = await readable(() =>
    createCanonicalActivityReader(store).getStreams({
      id: activityId,
      channels: ["time", "power", "heart_rate"],
    }),
  );
  const time = streams?.channels.time;
  if (time === undefined || time.every((at) => at === null)) return null;
  const power = streams?.channels.power ?? [];
  const heartRate = streams?.channels.heart_rate ?? [];
  // intervals.icu's summary lands a time stream of only the ride's start and end; that is no file.
  const summaryOnly =
    time.filter((at) => at !== null).length <= 2 &&
    [...power, ...heartRate].every((value) => value === null);
  return summaryOnly ? null : { time, power, heartRate };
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

function intervalsSamples(
  rideStartS: number,
  records: readonly IntervalsRecord[],
  found: ReadonlyMap<string, IcuStreams>,
): RideSample[] | null {
  const withStreams = records.flatMap((record) => {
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

function waitEndOf(records: readonly IntervalsRecord[]): number | null {
  const sent = records.filter((record) => !record.typedIn);
  if (sent.length === 0) return null;
  return Math.min(...sent.map((record) => record.startS)) * 1_000 + RIDE_FILE_WAIT_MS;
}

function fileOf(
  records: readonly IntervalsRecord[],
  streams: boolean,
  check: RideStreamCheck | null,
  waitEndsAtMs: number | null,
): RideFile {
  if (streams || records.length === 0) return "arrived";
  if (waitEndsAtMs === null) return "typed-in";
  const answeredAtMs = check?.answeredAtMs ?? null;
  return answeredAtMs !== null && answeredAtMs >= waitEndsAtMs ? "summary-only" : "waiting";
}

async function lastCaptureMs(store: SqlStore): Promise<number | null> {
  const row = await store.get(
    `SELECT MAX(committed_epoch_seconds) AS at FROM training_history_coverage_commit
WHERE authority_kind='reference-capture'`,
  );
  return typeof row?.at === "number" ? row.at * 1_000 : null;
}

export function checkTargetOf(data: RideData): IntervalsRecord | null {
  return data.file === "waiting" ? (data.records.find((record) => !record.typedIn) ?? null) : null;
}

export async function readRideData(
  store: SqlStore,
  activityId: string,
  providerActivityId: string | null,
): Promise<RideData> {
  const records = await intervalsRecords(store, activityId, providerActivityId);
  const channels = await fileChannels(store, activityId);
  const found = await readIcuStreams(store, new Set(records.map((record) => record.id)));
  const streams =
    channels !== null ||
    [...found.values()].some((stream) => stream.time.some((at) => at !== null));
  const check = (await createRideStreamCheckRepository(store).read(activityId)) ?? null;
  const captured = await lastCaptureMs(store);
  const answered = check?.answeredAtMs ?? null;
  const waitEndsAtMs = waitEndOf(records);
  return {
    records,
    file: fileOf(records, streams, check, waitEndsAtMs),
    streams,
    check,
    waitEndsAtMs,
    checkedAtMs:
      answered === null || captured === null
        ? (answered ?? captured)
        : Math.max(answered, captured),
    samples: (rideStartS) => {
      if (channels !== null && [...channels.power, ...channels.heartRate].some((v) => v !== null)) {
        return samplesFrom(
          channels.time.map((at) => (at === null ? null : at - rideStartS)),
          channels.power,
          channels.heartRate,
        );
      }
      return intervalsSamples(rideStartS, records, found);
    },
  };
}
