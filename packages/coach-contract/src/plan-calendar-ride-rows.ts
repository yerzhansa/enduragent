import { z } from "zod";

const ActivityIdSchema = z.string().regex(/^[0-9a-f]{64}$/u);
const ZoneSecondsSchema = z.array(z.number().int().min(0).max(31_536_000)).max(12);

export const PLAN_CALENDAR_RIDE_ROWS_MAX = 2_000;

export const PLAN_CALENDAR_RIDE_ROW_NUMBERS = [
  "timeS",
  "avgPowerW",
  "avgHeartRateBpm",
  "distanceM",
  "startS",
  "maxPowerW",
  "maxHeartRateBpm",
  "weightedPowerW",
  "elapsedS",
  "minPowerW",
  "intensityPct",
  "powerToWeightWkg",
  "maxPowerToWeightWkg",
  "powerZone",
  "powerZoneFromW",
  "powerZoneToW",
  "powerVariabilityPct",
  "minHeartRateBpm",
  "decouplingPct",
  "avgCadenceRpm",
  "maxCadenceRpm",
  "minCadenceRpm",
  "avgSpeedMps",
  "maxSpeedMps",
  "minSpeedMps",
  "workKj",
  "workAboveFtpKj",
  "calories",
  "load",
  "strainScore",
  "strainFromCp",
  "strainFromWPrime",
  "strainFromPMax",
  "ascentM",
  "descentM",
  "avgAltitudeM",
  "minAltitudeM",
  "maxAltitudeM",
  "avgGradePct",
  "maxUpGradePct",
  "maxDownGradePct",
  "leftBalancePct",
  "avgTemperatureC",
  "maxTemperatureC",
  "avgTorqueNm",
  "maxTorqueNm",
  "minTorqueNm",
  "wbalStartKj",
  "wbalEndKj",
  "avgStrideM",
  "avgStepLengthM",
] as const;
export const PlanCalendarRideRowNumberSchema = z.enum(PLAN_CALENDAR_RIDE_ROW_NUMBERS);
export type PlanCalendarRideRowNumber = z.infer<typeof PlanCalendarRideRowNumberSchema>;

export const PlanCalendarRideRowTypeSchema = z.enum(["work", "recovery", "warm-up", "cool-down"]);
export type PlanCalendarRideRowType = z.infer<typeof PlanCalendarRideRowTypeSchema>;

export const PlanCalendarRideRowCalculatedSchema = z.enum([
  "avgPowerW",
  "maxPowerW",
  "avgHeartRateBpm",
  "maxHeartRateBpm",
]);
export type PlanCalendarRideRowCalculated = z.infer<typeof PlanCalendarRideRowCalculatedSchema>;

export const PlanCalendarRideRowSchema = z
  .object({
    numbers: z.partialRecord(PlanCalendarRideRowNumberSchema, z.number().finite()),
    type: PlanCalendarRideRowTypeSchema.nullable(),
    name: z.string().min(1).max(120).nullable(),
    powerZoneS: ZoneSecondsSchema,
    heartRateZoneS: ZoneSecondsSchema,
    calculated: z.array(PlanCalendarRideRowCalculatedSchema).max(4),
  })
  .strict();
export type PlanCalendarRideRow = z.infer<typeof PlanCalendarRideRowSchema>;

const NoRowsSchema = z
  .object({ kind: z.literal("none"), reason: z.enum(["not-recorded", "no-file", "not-read"]) })
  .strict();
const RowsSchema = z.array(PlanCalendarRideRowSchema).min(1).max(PLAN_CALENDAR_RIDE_ROWS_MAX);

export const PlanCalendarRideLapsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rows"), rows: RowsSchema }).strict(),
  NoRowsSchema,
]);
export type PlanCalendarRideLaps = z.infer<typeof PlanCalendarRideLapsSchema>;

export const PlanCalendarRideIntervalsSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("rows"),
      source: z.enum(["intervals-icu", "intervals-icu-synced"]),
      rows: RowsSchema,
    })
    .strict(),
  NoRowsSchema,
]);
export type PlanCalendarRideIntervals = z.infer<typeof PlanCalendarRideIntervalsSchema>;

export const PlanCalendarRideRowsParamsSchema = z
  .object({ action: z.literal("ride-rows"), activityId: ActivityIdSchema })
  .strict();

export const PlanCalendarRideRowsReadSchema = z
  .object({
    status: z.literal("ride-rows"),
    activityId: ActivityIdSchema,
    laps: PlanCalendarRideLapsSchema,
    intervals: PlanCalendarRideIntervalsSchema,
  })
  .strict();
export type PlanCalendarRideRowsRead = z.infer<typeof PlanCalendarRideRowsReadSchema>;
