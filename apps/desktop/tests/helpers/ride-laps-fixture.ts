import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createNodeImportRuntime } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { framedFit } from "../../../../packages/coach/tests/helpers/fit-file.js";
import { mapActivityLanding } from "../../../../packages/sync-intervals-icu/src/landing.js";

const FIT_EPOCH_S = 631_065_600;
const ENUM = 0x00;
const SINT8 = 0x01;
const UINT8 = 0x02;
const SINT16 = 0x83;
const UINT16 = 0x84;
const UINT32 = 0x86;
const UINT32Z = 0x8c;
export const HEAD_UNIT_MAKER = 32;
export const INTERVALS_ICU_MAKER = 255;

interface Field {
  readonly number: number;
  readonly size: 1 | 2 | 4;
  readonly baseType: number;
  readonly value: number | readonly number[];
}

interface Message {
  readonly global: number;
  readonly fields: readonly Field[];
}

const INTENSITY = { active: 0, rest: 1, warmup: 2, cooldown: 3, recovery: 4 } as const;

export interface LapDetail {
  readonly intensity?: keyof typeof INTENSITY;
  readonly weightedPowerW?: number;
  readonly minHeartRateBpm?: number;
  readonly averageCadenceRpm?: number;
  readonly maxCadenceRpm?: number;
  readonly averageSpeedKmh?: number;
  readonly maxSpeedKmh?: number;
  readonly workKj?: number;
  readonly calories?: number;
  readonly ascentM?: number;
  readonly descentM?: number;
  readonly averageAltitudeM?: number;
  readonly minAltitudeM?: number;
  readonly maxAltitudeM?: number;
  readonly averageGradePct?: number;
  readonly steepestClimbPct?: number;
  readonly steepestDescentPct?: number;
  readonly leftLegPct?: number;
  readonly averageTemperatureC?: number;
  readonly maxTemperatureC?: number;
  readonly powerZoneS?: readonly number[];
  readonly heartRateZoneS?: readonly number[];
}

export interface Stretch {
  readonly seconds: number;
  readonly elapsedSeconds?: number;
  readonly meters: number;
  readonly averagePowerW: number;
  readonly maxPowerW: number;
  readonly averageHeartRateBpm: number;
  readonly maxHeartRateBpm: number;
  readonly detail?: LapDetail;
}

export interface IntervalStretch extends Stretch {
  readonly type: "WORK" | "RECOVERY";
  readonly label?: string;
  readonly extra?: Readonly<Record<string, number>>;
}

export interface FixtureRide {
  readonly id: string;
  readonly start: string;
  readonly localStart?: string;
  readonly name: string;
}

function elapsed(stretch: Stretch): number {
  return stretch.elapsedSeconds ?? stretch.seconds;
}

export function startOf(stretches: readonly Stretch[], index: number): number {
  return stretches.slice(0, index).reduce((total, stretch) => total + elapsed(stretch), 0);
}

function total(stretches: readonly Stretch[], of: "seconds" | "meters" | "elapsed"): number {
  return stretches.reduce(
    (sum, stretch) => sum + (of === "elapsed" ? elapsed(stretch) : stretch[of]),
    0,
  );
}

export function intervalsActivity(ride: FixtureRide, laps: readonly Stretch[]) {
  return {
    id: ride.id,
    name: ride.name,
    type: "Ride",
    source: "WAHOO",
    file_type: "fit",
    device_name: "WAHOO ELEMNT BOLT",
    start_date: ride.start,
    start_date_local: ride.localStart ?? ride.start.replace("Z", ""),
    moving_time: total(laps, "seconds"),
    elapsed_time: total(laps, "elapsed"),
    distance: total(laps, "meters"),
    device_watts: true,
    has_heartrate: true,
    icu_lap_count: laps.length,
    icu_training_load: 44,
    icu_ftp: 280,
    icu_average_watts: 197,
    icu_weighted_avg_watts: 219,
    average_heartrate: 140,
  };
}

export function intervalsAnswer(ride: FixtureRide, intervals: readonly IntervalStretch[]) {
  return {
    id: ride.id,
    icu_intervals: intervals.map((interval, index) => ({
      id: index + 1,
      type: interval.type,
      ...(interval.label === undefined ? {} : { label: interval.label }),
      start_index: startOf(intervals, index),
      end_index: startOf(intervals, index + 1),
      start_time: startOf(intervals, index),
      end_time: startOf(intervals, index + 1),
      elapsed_time: elapsed(interval),
      moving_time: interval.seconds,
      distance: interval.meters,
      average_watts: interval.averagePowerW,
      max_watts: interval.maxPowerW,
      average_heartrate: interval.averageHeartRateBpm,
      max_heartrate: interval.maxHeartRateBpm,
      ...interval.extra,
    })),
    icu_groups: [],
  };
}

function littleEndian(value: number, size: number): number[] {
  const unsigned = value < 0 ? value + 256 ** size : value;
  return Array.from({ length: size }, (_, index) => Math.floor(unsigned / 256 ** index) % 256);
}

function valuesOf(field: Field): readonly number[] {
  return typeof field.value === "number" ? [field.value] : field.value;
}

function fitTime(epochS: number, number = 253): Field {
  return { number, size: 4, baseType: UINT32, value: epochS - FIT_EPOCH_S };
}

function encoded(message: Message): number[] {
  const definition = [0x40, 0, 0, ...littleEndian(message.global, 2), message.fields.length];
  for (const field of message.fields) {
    definition.push(field.number, field.size * valuesOf(field).length, field.baseType);
  }
  const data = [0x00];
  for (const field of message.fields) {
    for (const value of valuesOf(field)) data.push(...littleEndian(value, field.size));
  }
  return [...definition, ...data];
}

function samplesWithMeanAndPeak(average: number, max: number, count: number): number[] {
  if (count === 1) return [average];
  const rest = count * average - max;
  const low = Math.floor(rest / (count - 1));
  const raised = rest - low * (count - 1);
  return [max, ...Array.from({ length: count - 1 }, (_, index) => low + (index < raised ? 1 : 0))];
}

function detailFields(detail: LapDetail): Field[] {
  const fields: Field[] = [];
  const add = (
    value: number | undefined,
    number: number,
    size: 1 | 2 | 4,
    baseType: number,
    scale = 1,
    offset = 0,
  ): void => {
    if (value !== undefined) {
      fields.push({ number, size, baseType, value: Math.round((value + offset) * scale) });
    }
  };
  add(detail.calories, 11, 2, UINT16);
  add(detail.averageSpeedKmh, 13, 2, UINT16, 1_000 / 3.6);
  add(detail.maxSpeedKmh, 14, 2, UINT16, 1_000 / 3.6);
  add(detail.averageCadenceRpm, 17, 1, UINT8);
  add(detail.maxCadenceRpm, 18, 1, UINT8);
  add(detail.ascentM, 21, 2, UINT16);
  add(detail.descentM, 22, 2, UINT16);
  if (detail.intensity !== undefined) add(INTENSITY[detail.intensity], 23, 1, ENUM);
  add(detail.weightedPowerW, 33, 2, UINT16);
  add(detail.leftLegPct, 34, 2, UINT16, 100);
  add(detail.workKj, 41, 4, UINT32, 1_000);
  add(detail.averageAltitudeM, 42, 2, UINT16, 5, 500);
  add(detail.maxAltitudeM, 43, 2, UINT16, 5, 500);
  add(detail.averageGradePct, 45, 2, SINT16, 100);
  add(detail.steepestClimbPct, 48, 2, SINT16, 100);
  add(detail.steepestDescentPct, 49, 2, SINT16, 100);
  add(detail.averageTemperatureC, 50, 1, SINT8);
  add(detail.maxTemperatureC, 51, 1, SINT8);
  add(detail.minAltitudeM, 62, 2, UINT16, 5, 500);
  add(detail.minHeartRateBpm, 63, 1, UINT8);
  for (const [zones, number] of [
    [detail.heartRateZoneS, 57],
    [detail.powerZoneS, 60],
  ] as const) {
    if (zones !== undefined) {
      fields.push({ number, size: 4, baseType: UINT32, value: zones.map((s) => s * 1_000) });
    }
  }
  return fields;
}

export function rideFit(
  ride: FixtureRide,
  maker: number,
  laps: readonly Stretch[],
  options: { readonly lapNumbers?: boolean; readonly localTime?: boolean } = {},
): Uint8Array<ArrayBuffer> {
  const startS = Date.parse(ride.start) / 1_000;
  const rideS = total(laps, "elapsed");
  const messages: Message[] = [
    {
      global: 0,
      fields: [
        { number: 0, size: 1, baseType: ENUM, value: 4 },
        { number: 1, size: 2, baseType: UINT16, value: maker },
        { number: 3, size: 4, baseType: UINT32Z, value: 90_499 },
        fitTime(startS, 4),
      ],
    },
  ];
  let lapStartS = startS;
  for (const lap of laps) {
    const samples = Math.ceil(lap.seconds / 10);
    const heartRate = samplesWithMeanAndPeak(lap.averageHeartRateBpm, lap.maxHeartRateBpm, samples);
    const power = samplesWithMeanAndPeak(lap.averagePowerW, lap.maxPowerW, samples);
    for (let index = 0; index < samples; index += 1) {
      messages.push({
        global: 20,
        fields: [
          fitTime(lapStartS + index * 10),
          { number: 3, size: 1, baseType: UINT8, value: heartRate[index] ?? 0 },
          { number: 7, size: 2, baseType: UINT16, value: power[index] ?? 0 },
        ],
      });
    }
    messages.push({
      global: 19,
      fields: [
        fitTime(lapStartS + elapsed(lap)),
        fitTime(lapStartS, 2),
        { number: 7, size: 4, baseType: UINT32, value: elapsed(lap) * 1_000 },
        { number: 8, size: 4, baseType: UINT32, value: lap.seconds * 1_000 },
        { number: 9, size: 4, baseType: UINT32, value: lap.meters * 100 },
        ...(options.lapNumbers === false
          ? []
          : ([
              { number: 15, size: 1, baseType: UINT8, value: lap.averageHeartRateBpm },
              { number: 16, size: 1, baseType: UINT8, value: lap.maxHeartRateBpm },
              { number: 19, size: 2, baseType: UINT16, value: lap.averagePowerW },
              { number: 20, size: 2, baseType: UINT16, value: lap.maxPowerW },
              ...detailFields(lap.detail ?? {}),
            ] as const)),
      ],
    });
    lapStartS += elapsed(lap);
  }
  const endS = startS + rideS;
  messages.push(
    {
      global: 18,
      fields: [
        fitTime(endS),
        fitTime(startS, 2),
        { number: 7, size: 4, baseType: UINT32, value: rideS * 1_000 },
        { number: 8, size: 4, baseType: UINT32, value: total(laps, "seconds") * 1_000 },
        { number: 9, size: 4, baseType: UINT32, value: total(laps, "meters") * 100 },
        { number: 5, size: 1, baseType: ENUM, value: 2 },
        { number: 6, size: 1, baseType: ENUM, value: 0 },
        { number: 25, size: 2, baseType: UINT16, value: 0 },
        { number: 26, size: 2, baseType: UINT16, value: laps.length },
      ],
    },
    {
      global: 34,
      fields: [
        fitTime(endS),
        { number: 1, size: 2, baseType: UINT16, value: 1 },
        ...(options.localTime === false
          ? []
          : ([
              { number: 5, size: 4, baseType: UINT32, value: endS + 3_600 - FIT_EPOCH_S },
            ] as const)),
      ],
    },
  );
  return framedFit(new Uint8Array(messages.flatMap(encoded)));
}

export async function landRideSyncedFromIntervals(
  athleteHome: string,
  activity: ReturnType<typeof intervalsActivity>,
  syncedFile: Uint8Array<ArrayBuffer> | null,
): Promise<void> {
  const storeDir = join(athleteHome, "store");
  await mkdir(storeDir, { recursive: true, mode: 0o700 });
  const store = openSqliteStorage(join(storeDir, "store.db"));
  try {
    await runMigrations(store, MIGRATIONS);
    const node = createNodeImportRuntime({ archiveDir: join(athleteHome, "archive"), store });
    const archiveInstant = { epochSeconds: Date.parse(activity.start_date) / 1_000 };
    const snapshot = await node.archive.writeSnapshot(activity, archiveInstant);
    await node.importBatchWithReport({
      files: [],
      platform_records: [
        await mapActivityLanding({ normalized: activity, archiveInstant, archive: snapshot }),
      ],
    });
    if (syncedFile === null) return;
    const file = await node.archive.writeArtifact(syncedFile, "fit", archiveInstant);
    await node.importBatchWithReport({
      files: [
        {
          input_path: `intervals-icu/${activity.id}.fit`,
          ext: "fit",
          bytes: syncedFile,
          source_evidence: {
            container: null,
            entry: {
              source: "intervals-icu",
              lane: "bulk-fit",
              externalId: activity.id,
              artifactKind: "raw_file",
              archiveAddress: file.address,
              archiveRelPath: file.relPath,
              archiveEpochSeconds: archiveInstant.epochSeconds,
            },
          },
        },
      ],
      platform_records: [],
    });
  } finally {
    await store.close();
  }
}
