import {
  ActivitySchema,
  FtpHistoryPointSchema,
  IcuIntervalRepSchema,
  PlannedEventSchema,
  WeeklyRollupSchema,
  WellnessDaySchema,
  ZoneTimesSchema,
} from "@enduragent/kernel/reference/schemas";
import { shiftIsoToSyntheticEpoch } from "./shift-to-synthetic-epoch.js";

const SCHEMA_DERIVED_ALLOW: ReadonlySet<string> = new Set([
  ...Object.keys(ActivitySchema.shape),
  ...Object.keys(WellnessDaySchema.shape),
  ...Object.keys(FtpHistoryPointSchema.shape),
  ...Object.keys(IcuIntervalRepSchema.shape),
  ...Object.keys(WeeklyRollupSchema.shape),
  ...Object.keys(PlannedEventSchema.shape),
  ...Object.keys(ZoneTimesSchema.shape),
]);

const EXTRA_ALLOW: ReadonlySet<string> = new Set([
  "activities",
  "wellness",
  "ftp_history",

  "secs",

  "sportInfo",
  "eftp",
]);

export const ALLOWED_FIXTURE_KEYS: ReadonlySet<string> = new Set([
  ...SCHEMA_DERIVED_ALLOW,
  ...EXTRA_ALLOW,
]);

const WELLNESS_DATE_ID_RE = /^\d{4}-\d{2}-\d{2}$/;
const ZONE_LABEL_RE = /^[A-Z][A-Za-z0-9]{0,3}$/;
const ID_NUMERIC_MOCK = 12345;

type Transform = (value: unknown) => unknown;

const FTP_HISTORY_SOURCE_VALUES: ReadonlySet<unknown> = new Set(["test", "estimate"]);

const TRANSFORMS: ReadonlyMap<string, Transform> = new Map<string, Transform>([
  [
    "id",
    (v) => {
      if (v === null || v === undefined) return v;
      if (typeof v === "string") {
        if (WELLNESS_DATE_ID_RE.test(v)) return shiftIsoToSyntheticEpoch(v);

        if (ZONE_LABEL_RE.test(v)) return v;
      }
      return ID_NUMERIC_MOCK;
    },
  ],
  ["start_date_local", (v) => (typeof v === "string" ? shiftIsoToSyntheticEpoch(v) : v)],

  ["date", (v) => (typeof v === "string" ? shiftIsoToSyntheticEpoch(v) : v)],
  ["paired_event_id", (v) => (v === null || v === undefined ? v : ID_NUMERIC_MOCK)],
  ["name", (v) => (v === null || v === undefined ? v : "sanitized")],
  ["description", (v) => (v === null || v === undefined ? v : "sanitized")],
  [
    "source",
    (v) => {
      if (v === null || v === undefined) return v;
      if (FTP_HISTORY_SOURCE_VALUES.has(v)) return v;

      return undefined;
    },
  ],
]);

export interface SanitizeOptions {
  seed?: string;
}

export interface SanitizeSummary {
  droppedKeys: Record<string, number>;

  transformedKeys: Record<string, number>;
}

export function sanitizeFixture(input: unknown, _opts?: SanitizeOptions): unknown {
  return walk(input, makeSummary());
}

export function sanitizeFixtureWithSummary(
  input: unknown,
  _opts?: SanitizeOptions,
): { data: unknown; summary: SanitizeSummary } {
  const summary = makeSummary();
  const data = walk(input, summary);
  return { data, summary };
}

function makeSummary(): SanitizeSummary {
  return { droppedKeys: {}, transformedKeys: {} };
}

function bump(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function walk(value: unknown, summary: SanitizeSummary): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => walk(item, summary));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (!ALLOWED_FIXTURE_KEYS.has(key)) {
        bump(summary.droppedKeys, key);
        continue;
      }
      const transform = TRANSFORMS.get(key);
      if (transform !== undefined) {
        const transformed = transform(v);

        if (transformed === undefined && v !== undefined) {
          bump(summary.droppedKeys, key);
          continue;
        }
        out[key] = transformed;
        bump(summary.transformedKeys, key);
        continue;
      }
      out[key] = walk(v, summary);
    }
    return out;
  }
  return value;
}
