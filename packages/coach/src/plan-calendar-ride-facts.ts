import type { SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";
import { intervalsActivityField } from "./intervals-activity-field.js";

export interface RideFileFacts {
  readonly intervalsActivityIds: readonly string[];
  readonly weightedPowerW: number | null;
  readonly powerZoneSeconds: number[] | null;
}

const INTERVALS_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const MAX_WATTS = 20_000;
const MAX_ZONE_SECONDS = 31_536_000;

const PowerZoneSchema = z.looseObject({
  id: z
    .string()
    .regex(/^z(?:[1-9]|1\d|20)$/iu)
    .transform((id) => Number(id.slice(1))),
  secs: z.number().nonnegative(),
});

const NO_FILE_FACTS: RideFileFacts = Object.freeze({
  intervalsActivityIds: [],
  weightedPowerW: null,
  powerZoneSeconds: null,
});

function intervalsIdsOf(value: unknown): string[] {
  const ids: unknown = typeof value === "string" ? JSON.parse(value) : [];
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && INTERVALS_ID.test(id)).sort()
    : [];
}

function wattsOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_WATTS, Math.max(0, Math.round(value)))
    : null;
}

function powerZoneSecondsOf(value: unknown): number[] | null {
  const entries: unknown = typeof value === "string" ? JSON.parse(value) : null;
  if (!Array.isArray(entries)) return null;
  const byZone = new Map<number, number>();
  for (const entry of entries) {
    const zone = PowerZoneSchema.safeParse(entry);
    if (zone.success) {
      byZone.set(zone.data.id, Math.min(MAX_ZONE_SECONDS, Math.round(zone.data.secs)));
    }
  }
  if (byZone.size === 0) return null;
  return Array.from(
    { length: Math.max(...byZone.keys()) },
    (_, index) => byZone.get(index + 1) ?? 0,
  );
}

export function comparedIntervalsActivity(
  ids: readonly string[],
  matched: string | null,
): string | null {
  return ids.find((id) => id === matched) ?? ids[0] ?? null;
}

export function rideFileFactsOf(
  facts: ReadonlyMap<string, RideFileFacts>,
  activityId: string,
): RideFileFacts {
  return facts.get(activityId) ?? NO_FILE_FACTS;
}

export async function readRideFileFacts(
  store: SqlStore,
  range: { readonly startDateKey: number; readonly endDateKey: number },
): Promise<ReadonlyMap<string, RideFileFacts>> {
  const rows = await store.all(
    `SELECT s.session_key,
  (SELECT json_group_array(sr.external_id) FROM source_record sr
   WHERE sr.session_key=s.session_key AND sr.source='intervals-icu') AS intervals_ids,
  ${intervalsActivityField("s.session_key", "icu_weighted_avg_watts", "number")} AS weighted,
  ${intervalsActivityField("s.session_key", "icu_zone_times", "array")} AS zones
FROM session s WHERE s.local_date_key BETWEEN ? AND ?`,
    [range.startDateKey, range.endDateKey],
  );
  return new Map(
    rows.flatMap((row) =>
      typeof row.session_key === "string"
        ? [
            [
              row.session_key,
              {
                intervalsActivityIds: intervalsIdsOf(row.intervals_ids),
                weightedPowerW: wattsOf(row.weighted),
                powerZoneSeconds: powerZoneSecondsOf(row.zones),
              },
            ],
          ]
        : [],
    ),
  );
}
