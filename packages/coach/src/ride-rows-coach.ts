import type { AthleteDataReader } from "@enduragent/core";
import type { RideRowFields } from "@enduragent/kernel/planning";
import type { CalculatedLapField } from "./ride-row-formulas.js";
import type {
  RideIntervalsSource,
  RideLapsSource,
  RideRows,
  RideRowsPart,
  RideRowsRead,
  RideRowsVocabulary,
} from "./ride-rows.js";

const MAX_COACH_ROWS = 60;

type Cell = number | string | null;

interface Column {
  readonly key: string;
  readonly names: Readonly<Record<RideRowsVocabulary, readonly string[]>>;
  readonly scale?: number;
  readonly digits?: number;
}

const CALCULATED_COLUMNS: Readonly<Record<CalculatedLapField, string>> = {
  avg_power: "avgPowerW",
  max_power: "maxPowerW",
  avg_heart_rate: "avgHeartRateBpm",
  max_heart_rate: "maxHeartRateBpm",
};

const COLUMNS: readonly Column[] = [
  { key: "elapsedS", names: { fit: ["total_elapsed_time"], "intervals-icu": ["elapsed_time"] } },
  { key: "timerS", names: { fit: ["total_timer_time"], "intervals-icu": [] } },
  { key: "movingS", names: { fit: ["total_moving_time"], "intervals-icu": ["moving_time"] } },
  { key: "type", names: { fit: ["intensity"], "intervals-icu": ["type"] } },
  { key: "label", names: { fit: [], "intervals-icu": ["label"] } },
  { key: "distanceM", names: { fit: ["total_distance"], "intervals-icu": ["distance"] } },
  { key: "avgPowerW", names: { fit: ["avg_power"], "intervals-icu": ["average_watts"] } },
  { key: "maxPowerW", names: { fit: ["max_power"], "intervals-icu": ["max_watts"] } },
  {
    key: "normalizedPowerW",
    names: { fit: ["normalized_power"], "intervals-icu": ["weighted_average_watts"] },
  },
  {
    key: "workKj",
    names: { fit: ["total_work"], "intervals-icu": ["joules"] },
    scale: 0.001,
    digits: 1,
  },
  {
    key: "avgHeartRateBpm",
    names: { fit: ["avg_heart_rate"], "intervals-icu": ["average_heartrate"] },
  },
  {
    key: "maxHeartRateBpm",
    names: { fit: ["max_heart_rate"], "intervals-icu": ["max_heartrate"] },
  },
  {
    key: "minHeartRateBpm",
    names: { fit: ["min_heart_rate"], "intervals-icu": ["min_heartrate"] },
  },
  { key: "avgCadenceRpm", names: { fit: ["avg_cadence"], "intervals-icu": ["average_cadence"] } },
  { key: "maxCadenceRpm", names: { fit: ["max_cadence"], "intervals-icu": ["max_cadence"] } },
  {
    key: "avgSpeedKph",
    names: { fit: ["enhanced_avg_speed", "avg_speed"], "intervals-icu": ["average_speed"] },
    scale: 3.6,
    digits: 1,
  },
  {
    key: "maxSpeedKph",
    names: { fit: ["enhanced_max_speed", "max_speed"], "intervals-icu": ["max_speed"] },
    scale: 3.6,
    digits: 1,
  },
  { key: "ascentM", names: { fit: ["total_ascent"], "intervals-icu": ["total_elevation_gain"] } },
  { key: "descentM", names: { fit: ["total_descent"], "intervals-icu": [] } },
  { key: "calories", names: { fit: ["total_calories"], "intervals-icu": [] } },
];

const LAP_SOURCES: Readonly<Record<RideLapsSource, string>> = {
  "original-file": "original ride file from the recording device",
  "imported-file": "imported ride file",
  "times-only": "ride file, lap times only",
};

const INTERVAL_SOURCES: Readonly<Record<RideIntervalsSource, string>> = {
  "intervals-icu": "intervals.icu intervals",
  "intervals-icu-file": "intervals.icu intervals, from the synced ride file",
};

const CALCULATED_NOTE =
  "The source recorded no value for the columns a row's `calculated` cell names. " +
  "The app averaged them from the ride's samples.";

const UNAVAILABLE = {
  "not-recorded": "none recorded for this ride",
  "no-file": "this ride has no original file",
  "not-read": "not read yet: offline or the download failed",
} as const;

export interface CoachRideTable {
  readonly source: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly Cell[])[];
  readonly calculatedNote?: string;
  readonly rowsLeftOut?: number;
}

export type CoachRidePart = CoachRideTable | { readonly unavailable: string };

function rounded(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function cellOf(row: RideRowFields, column: Column, vocabulary: RideRowsVocabulary): Cell {
  for (const name of column.names[vocabulary]) {
    const value = row[name];
    if (typeof value === "string") return value;
    if (typeof value === "number") {
      return rounded(value * (column.scale ?? 1), column.digits ?? 0);
    }
  }
  return null;
}

function startOffsetOf(
  row: RideRowFields,
  vocabulary: RideRowsVocabulary,
  rideStartS: number,
): Cell {
  const start = row.start_time;
  if (typeof start !== "number") return null;
  return Math.max(0, Math.round(vocabulary === "fit" ? start - rideStartS : start));
}

function tableOf<Source extends string>(
  part: RideRowsPart<Source>,
  sources: Readonly<Record<Source, string>>,
  rideStartS: number,
): CoachRidePart {
  if (part.kind === "none") return { unavailable: UNAVAILABLE[part.reason] };
  const shown = part.rows.slice(0, MAX_COACH_ROWS);
  const columns = COLUMNS.filter((column) =>
    shown.some((row) => cellOf(row, column, part.vocabulary) !== null),
  );
  const calculated = part.calculated;
  const marks = (index: number): Cell[] =>
    calculated === undefined
      ? []
      : [(calculated[index] ?? []).map((name) => CALCULATED_COLUMNS[name]).join(",") || null];
  return {
    source: sources[part.source],
    columns: [
      "n",
      "startOffsetS",
      ...columns.map((column) => column.key),
      ...(calculated === undefined ? [] : ["calculated"]),
    ],
    rows: shown.map((row, index) => [
      index + 1,
      startOffsetOf(row, part.vocabulary, rideStartS),
      ...columns.map((column) => cellOf(row, column, part.vocabulary)),
      ...marks(index),
    ]),
    ...(calculated === undefined ? {} : { calculatedNote: CALCULATED_NOTE }),
    ...(part.rows.length > shown.length ? { rowsLeftOut: part.rows.length - shown.length } : {}),
  };
}

export function coachRideRows(read: RideRowsRead): {
  readonly laps: CoachRidePart;
  readonly intervals: CoachRidePart;
} {
  return {
    laps: tableOf(read.laps, LAP_SOURCES, read.rideStartS),
    intervals: tableOf(read.intervals, INTERVAL_SOURCES, read.rideStartS),
  };
}

function activityIdOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("id" in value)) return null;
  return typeof value.id === "string" ? value.id : null;
}

export function withRideRows(
  reader: AthleteDataReader,
  rows: Pick<RideRows, "read">,
  logger?: { warn(event: string): void },
): AthleteDataReader {
  return {
    ...reader,
    async getActivity(input) {
      const result = await reader.getActivity(input);
      if (!result.ok) return result;
      const activityId = activityIdOf(result.value);
      if (activityId === null) return result;
      let read: RideRowsRead | undefined;
      try {
        read = await rows.read(activityId, { fetch: true });
      } catch {
        logger?.warn("ride_rows_not_read");
        return result;
      }
      if (read === undefined) return result;
      if (read.laps.kind === "none" && read.intervals.kind === "none") return result;
      return { ...result, value: { ...(result.value as object), ...coachRideRows(read) } };
    },
  };
}
