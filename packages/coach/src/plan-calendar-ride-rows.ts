import {
  PLAN_CALENDAR_RIDE_ROWS_MAX,
  type PlanCalendarRideIntervals,
  type PlanCalendarRideLaps,
  type PlanCalendarRideRow,
  type PlanCalendarRideRowCalculated,
  type PlanCalendarRideRowNumber,
  type PlanCalendarRideRowsRead,
  type PlanCalendarRideRowType,
} from "@enduragent/coach-contract";
import type { RideRowFields } from "@enduragent/kernel/planning";
import type { CalculatedLapField } from "./ride-row-formulas.js";
import type {
  RideIntervalsSource,
  RideRows,
  RideRowsPart,
  RideRowsVocabulary,
} from "./ride-rows.js";

type Table = "laps" | "intervals";

interface NumberSource {
  readonly fit?: readonly string[];
  readonly icu?: readonly string[];
  readonly scale?: number;
  readonly icuScale?: number;
  readonly icuFileScale?: number;
}

const NUMBERS: Readonly<Record<Exclude<PlanCalendarRideRowNumber, SpecialNumber>, NumberSource>> = {
  elapsedS: { fit: ["total_elapsed_time"], icu: ["elapsed_time"] },
  distanceM: { fit: ["total_distance"], icu: ["distance"] },
  avgPowerW: { fit: ["avg_power"], icu: ["average_watts"] },
  maxPowerW: { fit: ["max_power"], icu: ["max_watts"] },
  minPowerW: { icu: ["min_watts"] },
  weightedPowerW: { fit: ["normalized_power"], icu: ["weighted_average_watts"] },
  intensityPct: { icu: ["intensity"] },
  powerToWeightWkg: { icu: ["average_watts_kg"] },
  maxPowerToWeightWkg: { icu: ["max_watts_kg"] },
  powerZone: { icu: ["zone"] },
  powerZoneFromW: { icu: ["zone_min_watts"] },
  powerZoneToW: { icu: ["zone_max_watts"] },
  powerVariabilityPct: { icu: ["w5s_variability"], icuScale: 100 },
  avgHeartRateBpm: { fit: ["avg_heart_rate"], icu: ["average_heartrate"] },
  maxHeartRateBpm: { fit: ["max_heart_rate"], icu: ["max_heartrate"] },
  minHeartRateBpm: { fit: ["min_heart_rate"], icu: ["min_heartrate"] },
  decouplingPct: { icu: ["decoupling"] },
  avgCadenceRpm: { fit: ["avg_cadence"], icu: ["average_cadence"] },
  maxCadenceRpm: { fit: ["max_cadence"], icu: ["max_cadence"] },
  minCadenceRpm: { icu: ["min_cadence"] },
  avgSpeedMps: { fit: ["enhanced_avg_speed", "avg_speed"], icu: ["average_speed"] },
  maxSpeedMps: { fit: ["enhanced_max_speed", "max_speed"], icu: ["max_speed"] },
  minSpeedMps: { icu: ["min_speed"] },
  workKj: { fit: ["total_work"], icu: ["joules"], scale: 0.001 },
  workAboveFtpKj: { icu: ["joules_above_ftp"], scale: 0.001 },
  calories: { fit: ["total_calories"] },
  load: { icu: ["training_load"] },
  strainScore: { icu: ["strain_score"] },
  strainFromCp: { icu: ["ss_cp"] },
  strainFromWPrime: { icu: ["ss_w_prime"] },
  strainFromPMax: { icu: ["ss_p_max"] },
  ascentM: { fit: ["total_ascent"], icu: ["total_elevation_gain"] },
  descentM: { fit: ["total_descent"] },
  avgAltitudeM: { fit: ["enhanced_avg_altitude", "avg_altitude"] },
  minAltitudeM: { fit: ["enhanced_min_altitude", "min_altitude"], icu: ["min_altitude"] },
  maxAltitudeM: { fit: ["enhanced_max_altitude", "max_altitude"], icu: ["max_altitude"] },
  avgGradePct: {
    fit: ["avg_grade"],
    icu: ["average_gradient"],
    icuScale: 100,
    icuFileScale: 100,
  },
  maxUpGradePct: { fit: ["max_pos_grade"] },
  maxDownGradePct: { fit: ["max_neg_grade"] },
  avgTemperatureC: { fit: ["avg_temperature"], icu: ["average_temp"] },
  maxTemperatureC: { fit: ["max_temperature"] },
  avgTorqueNm: { icu: ["average_torque"] },
  maxTorqueNm: { icu: ["max_torque"] },
  minTorqueNm: { icu: ["min_torque"] },
  wbalStartKj: { icu: ["wbal_start"], scale: 0.001 },
  wbalEndKj: { icu: ["wbal_end"], scale: 0.001 },
  avgStrideM: { icu: ["average_stride"] },
  avgStepLengthM: { icu: ["average_step_length"], icuScale: 0.001 },
};

type SpecialNumber = "startS" | "timeS" | "leftBalancePct";

const TYPES: Readonly<Record<string, PlanCalendarRideRowType>> = {
  work: "work",
  active: "work",
  interval: "work",
  recovery: "recovery",
  rest: "recovery",
  warmup: "warm-up",
  cooldown: "cool-down",
};

const CALCULATED: Readonly<Record<CalculatedLapField, PlanCalendarRideRowCalculated>> = {
  avg_power: "avgPowerW",
  max_power: "maxPowerW",
  avg_heart_rate: "avgHeartRateBpm",
  max_heart_rate: "maxHeartRateBpm",
};

const INTERVALS_ICU_FILE: RideIntervalsSource = "intervals-icu-file";
const NAME_MAX = 120;
const ZONES_MAX = 12;

function numberOf(row: RideRowFields, names: readonly string[] | undefined): number | null {
  for (const name of names ?? []) {
    const value = row[name];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function timeWithoutStopsOf(
  row: RideRowFields,
  vocabulary: RideRowsVocabulary,
  table: Table,
): number | null {
  if (vocabulary === "intervals-icu") return numberOf(row, ["moving_time"]);
  return numberOf(
    row,
    table === "laps" ? ["total_timer_time"] : ["total_moving_time", "total_timer_time"],
  );
}

function leftBalanceOf(
  row: RideRowFields,
  vocabulary: RideRowsVocabulary,
  writtenByIntervalsIcu: boolean,
): number | null {
  const fit = vocabulary === "fit";
  const oneLegShare = numberOf(row, [fit ? "left_right_balance" : "avg_lr_balance"]);
  if (oneLegShare === null || oneLegShare < 0 || oneLegShare > 100) return null;
  const shareIsRightLegs = writtenByIntervalsIcu || row.left_right_balance_right === true;
  return shareIsRightLegs ? 100 - oneLegShare : oneLegShare;
}

function zoneSeconds(row: RideRowFields, name: string): number[] {
  const value = row[name];
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, ZONES_MAX)
    .map((seconds: number | null) =>
      seconds === null || seconds < 0 ? 0 : Math.min(31_536_000, Math.round(seconds)),
    );
}

function zoneCount(rows: readonly RideRowFields[], name: string): number {
  let count = 0;
  for (const row of rows) {
    const seconds = zoneSeconds(row, name);
    for (let index = seconds.length - 1; index >= count; index -= 1) {
      if ((seconds[index] ?? 0) > 0) {
        count = index + 1;
        break;
      }
    }
  }
  return count;
}

function zonesOf(row: RideRowFields, name: string, count: number): number[] {
  const seconds = zoneSeconds(row, name);
  return Array.from({ length: count }, (_, index) => seconds[index] ?? 0);
}

function typeOf(
  row: RideRowFields,
  vocabulary: RideRowsVocabulary,
): PlanCalendarRideRowType | null {
  const value = row[vocabulary === "fit" ? "intensity" : "type"];
  return typeof value === "string" ? (TYPES[value.toLowerCase()] ?? null) : null;
}

function nameOf(row: RideRowFields, vocabulary: RideRowsVocabulary): string | null {
  const value = vocabulary === "intervals-icu" ? row.label : undefined;
  if (typeof value !== "string") return null;
  const name = value.trim().slice(0, NAME_MAX);
  return name === "" ? null : name;
}

function rowsOf<Source extends string>(
  part: Extract<RideRowsPart<Source>, { kind: "rows" }>,
  table: Table,
  rideStartS: number,
): PlanCalendarRideRow[] {
  const fit = part.vocabulary === "fit";
  const icuFile = part.source === INTERVALS_ICU_FILE;
  const shown = part.rows.slice(0, PLAN_CALENDAR_RIDE_ROWS_MAX);
  const powerZones = fit && table === "laps" ? zoneCount(shown, "time_in_power_zone") : 0;
  const heartRateZones = fit && table === "laps" ? zoneCount(shown, "time_in_hr_zone") : 0;
  return shown.map((row, index) => {
    const numbers: Partial<Record<PlanCalendarRideRowNumber, number>> = {};
    const start = numberOf(row, ["start_time"]);
    if (start !== null) numbers.startS = Math.max(0, fit ? start - rideStartS : start);
    const time = timeWithoutStopsOf(row, part.vocabulary, table);
    if (time !== null) numbers.timeS = time;
    const left = leftBalanceOf(row, part.vocabulary, !fit || icuFile);
    if (left !== null) numbers.leftBalancePct = left;
    for (const [key, source] of Object.entries(NUMBERS)) {
      const value = numberOf(row, fit ? source.fit : source.icu);
      if (value === null) continue;
      const ownScale = fit ? (icuFile ? source.icuFileScale : undefined) : source.icuScale;
      const scale = ownScale ?? source.scale;
      numbers[key as keyof typeof NUMBERS] = value * (scale ?? 1);
    }
    return {
      numbers,
      type: table === "intervals" ? typeOf(row, part.vocabulary) : null,
      name: table === "intervals" ? nameOf(row, part.vocabulary) : null,
      powerZoneS: zonesOf(row, "time_in_power_zone", powerZones),
      heartRateZoneS: zonesOf(row, "time_in_hr_zone", heartRateZones),
      calculated: (part.calculated?.[index] ?? []).map((name) => CALCULATED[name]),
    };
  });
}

const NOT_READ = { kind: "none", reason: "not-read" } as const;

export async function readRidePageRows(
  deps: {
    readonly rideRows?: Pick<RideRows, "read">;
    readonly logger?: { warn(event: string): void };
  },
  activityId: string,
): Promise<PlanCalendarRideRowsRead> {
  const none = (): PlanCalendarRideRowsRead => ({
    status: "ride-rows",
    activityId,
    laps: NOT_READ,
    intervals: NOT_READ,
  });
  if (deps.rideRows === undefined) return none();
  let read;
  try {
    read = await deps.rideRows.read(activityId, { fetch: true });
  } catch {
    deps.logger?.warn("ride_page_rows_not_read");
    return none();
  }
  if (read === undefined) return none();
  const laps: PlanCalendarRideLaps =
    read.laps.kind === "none"
      ? read.laps
      : { kind: "rows", rows: rowsOf(read.laps, "laps", read.rideStartS) };
  const intervals: PlanCalendarRideIntervals =
    read.intervals.kind === "none"
      ? read.intervals
      : {
          kind: "rows",
          source:
            read.intervals.source === "intervals-icu" ? "intervals-icu" : "intervals-icu-synced",
          rows: rowsOf(read.intervals, "intervals", read.rideStartS),
        };
  return { status: "ride-rows", activityId, laps, intervals };
}
