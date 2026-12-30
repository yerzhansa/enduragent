import type {
  PlanCalendarRideRow,
  PlanCalendarRideRowNumber,
  PlanCalendarRideRowType,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { rideRowsClock, type RideRowsColumn } from "../../activity-review/ride-rows";

export type RideRowsTable = "laps" | "intervals";

type Shape =
  | { readonly as: "clock" }
  | { readonly as: "start" }
  | { readonly as: "number"; readonly digits: number; readonly scale?: number };

interface NumberColumn {
  readonly label: CatalogKey;
  readonly unit: CatalogKey | null;
  readonly shape: Shape;
}

const whole = { as: "number", digits: 0 } as const;
const tenth = { as: "number", digits: 1 } as const;
const hundredth = { as: "number", digits: 2 } as const;
const speed = { as: "number", digits: 1, scale: 3.6 } as const;

const WATTS = "activity.review.rows.unit.watts";
const WATTS_PER_KILO = "activity.review.rows.unit.wattsPerKilo";
const BPM = "activity.review.rows.unit.bpm";
const RPM = "activity.review.rows.unit.rpm";
const KMH = "activity.review.rows.unit.kmh";
const KJ = "activity.review.rows.unit.kilojoules";
const METRES = "activity.review.rows.unit.metres";
const PERCENT = "activity.review.rows.unit.percent";
const CELSIUS = "activity.review.rows.unit.celsius";
const TORQUE = "activity.review.rows.unit.newtonMetres";

const NUMBERS: Readonly<Record<PlanCalendarRideRowNumber, NumberColumn>> = {
  timeS: { label: "activity.review.rows.column.time", unit: null, shape: { as: "clock" } },
  avgPowerW: { label: "activity.review.rows.column.avgPower", unit: WATTS, shape: whole },
  avgHeartRateBpm: { label: "activity.review.rows.column.avgHeartRate", unit: BPM, shape: whole },
  distanceM: {
    label: "activity.review.rows.column.distance",
    unit: "activity.review.rows.unit.kilometres",
    shape: { as: "number", digits: 2, scale: 0.001 },
  },
  startS: { label: "activity.review.rows.column.start", unit: null, shape: { as: "start" } },
  maxPowerW: { label: "activity.review.rows.column.maxPower", unit: WATTS, shape: whole },
  maxHeartRateBpm: { label: "activity.review.rows.column.maxHeartRate", unit: BPM, shape: whole },
  weightedPowerW: { label: "activity.review.rows.column.weightedPower", unit: WATTS, shape: whole },
  elapsedS: { label: "activity.review.rows.column.elapsed", unit: null, shape: { as: "clock" } },
  minPowerW: { label: "activity.review.rows.column.minPower", unit: WATTS, shape: whole },
  intensityPct: {
    label: "activity.review.rows.column.intensity",
    unit: "activity.review.rows.unit.percentFtp",
    shape: whole,
  },
  powerToWeightWkg: {
    label: "activity.review.rows.column.powerToWeight",
    unit: WATTS_PER_KILO,
    shape: tenth,
  },
  maxPowerToWeightWkg: {
    label: "activity.review.rows.column.maxPowerToWeight",
    unit: WATTS_PER_KILO,
    shape: tenth,
  },
  powerZone: { label: "activity.review.rows.column.powerZone", unit: null, shape: whole },
  powerZoneFromW: { label: "activity.review.rows.column.powerZoneFrom", unit: WATTS, shape: whole },
  powerZoneToW: { label: "activity.review.rows.column.powerZoneTo", unit: WATTS, shape: whole },
  powerVariabilityPct: {
    label: "activity.review.rows.column.powerVariability",
    unit: PERCENT,
    shape: tenth,
  },
  minHeartRateBpm: { label: "activity.review.rows.column.minHeartRate", unit: BPM, shape: whole },
  decouplingPct: { label: "activity.review.rows.column.decoupling", unit: PERCENT, shape: tenth },
  avgCadenceRpm: { label: "activity.review.rows.column.avgCadence", unit: RPM, shape: whole },
  maxCadenceRpm: { label: "activity.review.rows.column.maxCadence", unit: RPM, shape: whole },
  minCadenceRpm: { label: "activity.review.rows.column.minCadence", unit: RPM, shape: whole },
  avgSpeedMps: { label: "activity.review.rows.column.avgSpeed", unit: KMH, shape: speed },
  maxSpeedMps: { label: "activity.review.rows.column.maxSpeed", unit: KMH, shape: speed },
  minSpeedMps: { label: "activity.review.rows.column.minSpeed", unit: KMH, shape: speed },
  workKj: { label: "activity.review.rows.column.work", unit: KJ, shape: whole },
  workAboveFtpKj: { label: "activity.review.rows.column.workAboveFtp", unit: KJ, shape: whole },
  calories: {
    label: "activity.review.rows.column.calories",
    unit: "activity.review.rows.unit.kilocalories",
    shape: whole,
  },
  load: { label: "activity.review.rows.column.load", unit: null, shape: whole },
  strainScore: { label: "activity.review.rows.column.strainScore", unit: null, shape: tenth },
  strainFromCp: { label: "activity.review.rows.column.strainFromCp", unit: null, shape: tenth },
  strainFromWPrime: {
    label: "activity.review.rows.column.strainFromWPrime",
    unit: null,
    shape: tenth,
  },
  strainFromPMax: { label: "activity.review.rows.column.strainFromPMax", unit: null, shape: tenth },
  ascentM: { label: "activity.review.rows.column.ascent", unit: METRES, shape: whole },
  descentM: { label: "activity.review.rows.column.descent", unit: METRES, shape: whole },
  avgAltitudeM: { label: "activity.review.rows.column.avgAltitude", unit: METRES, shape: whole },
  minAltitudeM: { label: "activity.review.rows.column.minAltitude", unit: METRES, shape: whole },
  maxAltitudeM: { label: "activity.review.rows.column.maxAltitude", unit: METRES, shape: whole },
  avgGradePct: { label: "activity.review.rows.column.avgGrade", unit: PERCENT, shape: tenth },
  maxUpGradePct: { label: "activity.review.rows.column.maxUpGrade", unit: PERCENT, shape: tenth },
  maxDownGradePct: {
    label: "activity.review.rows.column.maxDownGrade",
    unit: PERCENT,
    shape: tenth,
  },
  leftBalancePct: { label: "activity.review.rows.column.leftBalance", unit: PERCENT, shape: whole },
  avgTemperatureC: {
    label: "activity.review.rows.column.avgTemperature",
    unit: CELSIUS,
    shape: whole,
  },
  maxTemperatureC: {
    label: "activity.review.rows.column.maxTemperature",
    unit: CELSIUS,
    shape: whole,
  },
  avgTorqueNm: { label: "activity.review.rows.column.avgTorque", unit: TORQUE, shape: tenth },
  maxTorqueNm: { label: "activity.review.rows.column.maxTorque", unit: TORQUE, shape: tenth },
  minTorqueNm: { label: "activity.review.rows.column.minTorque", unit: TORQUE, shape: tenth },
  wbalStartKj: { label: "activity.review.rows.column.wbalStart", unit: KJ, shape: tenth },
  wbalEndKj: { label: "activity.review.rows.column.wbalEnd", unit: KJ, shape: tenth },
  avgStrideM: { label: "activity.review.rows.column.avgStride", unit: METRES, shape: hundredth },
  avgStepLengthM: {
    label: "activity.review.rows.column.avgStepLength",
    unit: METRES,
    shape: hundredth,
  },
};

const TYPES = {
  work: "activity.review.rows.type.work",
  recovery: "activity.review.rows.type.recovery",
  "warm-up": "activity.review.rows.type.warmUp",
  "cool-down": "activity.review.rows.type.coolDown",
} satisfies Record<PlanCalendarRideRowType, CatalogKey>;

export interface RideRowsText {
  heading(column: RideRowsColumn): { readonly label: string; readonly unit: string | null };
  cell(column: RideRowsColumn, row: PlanCalendarRideRow): string | null;
  rowNumber(index: number): string;
}

export function useRideRowsText(): RideRowsText {
  const { say, format } = usePhrasebook();
  const number = (value: number, shape: Extract<Shape, { as: "number" }>): string =>
    format.number(value * (shape.scale ?? 1), {
      minimumFractionDigits: shape.digits,
      maximumFractionDigits: shape.digits,
      useGrouping: false,
    });
  const zoneTime = (seconds: number | undefined): string | null =>
    seconds === undefined ? null : rideRowsClock(seconds, false);
  return {
    heading(column) {
      switch (column.kind) {
        case "number": {
          const known = NUMBERS[column.key];
          return { label: say(known.label), unit: known.unit === null ? null : say(known.unit) };
        }
        case "type":
          return { label: say("activity.review.rows.column.type"), unit: null };
        case "name":
          return { label: say("activity.review.rows.column.name"), unit: null };
        case "power-zone":
          return {
            label: say("activity.review.rows.column.powerZoneTime", { zone: column.zone }),
            unit: null,
          };
        case "heart-rate-zone":
          return {
            label: say("activity.review.rows.column.heartRateZoneTime", { zone: column.zone }),
            unit: null,
          };
      }
    },
    cell(column, row) {
      switch (column.kind) {
        case "number": {
          const value = row.numbers[column.key];
          if (value === undefined) return null;
          const shape = NUMBERS[column.key].shape;
          return shape.as === "number"
            ? number(value, shape)
            : rideRowsClock(value, shape.as === "start");
        }
        case "type":
          return row.type === null ? null : say(TYPES[row.type]);
        case "name":
          return row.name;
        case "power-zone":
          return zoneTime(row.powerZoneS[column.zone - 1]);
        case "heart-rate-zone":
          return zoneTime(row.heartRateZoneS[column.zone - 1]);
      }
    },
    rowNumber: (index) => format.number(index + 1, { useGrouping: false }),
  };
}
