import { canonicalJson, type ArchiveInstant } from "@enduragent/kernel/archive";
import type { HttpRequest, HttpResponse } from "@enduragent/kernel/ports";
import type { SourceLane } from "@enduragent/kernel/store";
import { activityIdentity } from "./landing.js";
import {
  advanceWindow,
  compactCursor,
  compareBinary,
  type CursorRange,
  type RangeCursor,
} from "./cursor.js";
import type { IntervalsRequester } from "./http.js";
import { civilDatePrefix, isSourceRestrictedRow } from "./lane-report.js";
import {
  MAX_JSON_BYTES,
  type DroppedActivityRowEvidence,
  type IntervalsIcuCheckpoint,
  type IntervalsLandingAcl,
} from "./types.js";

const BASE_URL = "https://intervals.icu";
const JSON_TYPE = "application/json";
export const ZIP_TYPE = "application/zip";

export function nonempty(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`${name} is invalid`);
  return value;
}

export function objectRow(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new TypeError(`${name} is invalid`);
  return value as Record<string, unknown>;
}

export function decodeActivityRow(payload: unknown, acl: IntervalsLandingAcl) {
  const row = objectRow(payload, "activity row");
  nonempty(row.type, "activity type");
  for (const [field, label] of [
    ["moving_time", "moving time"],
    ["elapsed_time", "elapsed time"],
  ] as const) {
    const item = row[field];
    if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0)
      throw new TypeError(`activity ${label} is invalid`);
  }
  const identity = activityIdentity(row);
  const normalized = acl.activity(structuredClone(row));
  acl.assertClean(normalized);
  return { row, identity, normalized };
}

export function baseContentType(response: HttpResponse): string {
  return (response.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
}

function parseJsonResponse(response: HttpResponse): unknown {
  if (response.status !== 200) throw new TypeError("intervals.icu JSON response is invalid");
  return readJsonBody(response);
}

export function readJsonBody(response: HttpResponse): unknown {
  if (baseContentType(response) !== JSON_TYPE)
    throw new TypeError("intervals.icu JSON response is invalid");
  if (response.body.byteLength > MAX_JSON_BYTES)
    throw new TypeError("intervals.icu JSON response is too large");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(response.body);
  } catch {
    throw new TypeError("intervals.icu JSON encoding is invalid");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new TypeError("intervals.icu JSON response is invalid");
  }
}

export function endpointUrl(
  path: string,
  params: readonly (readonly [string, string])[] = [],
): string {
  const url = new URL(path, BASE_URL);
  for (const [key, value] of params) url.searchParams.append(key, value);
  return url.toString();
}

export function rangeUrl(
  athleteId: string,
  endpoint: "activities" | "wellness",
  cursor: RangeCursor,
): string {
  return endpointUrl(`/api/v1/athlete/${encodeURIComponent(athleteId)}/${endpoint}`, [
    ["oldest", cursor.requestStart ?? cursor.window_start],
    ["newest", cursor.window_end],
  ]);
}

interface ActivityIndexEntry extends ReturnType<typeof activityIdentity> {
  readonly row: Record<string, unknown>;
}

class DropTally {
  private restricted = 0;
  private rest = 0;
  private readonly dates = new Set<string>();
  private undated = 0;
  record(entry: unknown): void {
    if (isSourceRestrictedRow(entry)) this.restricted += 1;
    else this.rest += 1;
    const date =
      entry !== null && typeof entry === "object" && !Array.isArray(entry)
        ? civilDatePrefix((entry as Record<string, unknown>).start_date_local)
        : null;
    if (date === null) this.undated += 1;
    else this.dates.add(date);
  }
  evidence(): DroppedActivityRowEvidence {
    return Object.freeze({
      sourceRestricted: this.restricted,
      other: this.rest,
      datedLocalDates: Object.freeze([...this.dates].sort(compareBinary)),
      undatedCount: this.undated,
    });
  }
}

interface ActivityScan {
  readonly rows: readonly ActivityIndexEntry[];
  readonly dropped: DroppedActivityRowEvidence;
}

export function activityIndex(value: unknown): ActivityScan {
  if (!Array.isArray(value)) throw new TypeError("activities response is invalid");
  const rows: ActivityIndexEntry[] = [];
  const tally = new DropTally();
  for (const entry of value) {
    const row = objectRow(entry, "activity row");
    const type = row.type;
    if (typeof type !== "string" || type.length === 0) {
      tally.record(row);
      continue;
    }
    for (const [field, label] of [
      ["moving_time", "moving time"],
      ["elapsed_time", "elapsed time"],
    ] as const) {
      const item = row[field];
      if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0)
        throw new TypeError(`activity ${label} is invalid`);
    }
    rows.push({ ...activityIdentity(row), row });
  }
  rows.sort((a, b) => compareBinary(a.key, b.key));
  return { rows, dropped: tally.evidence() };
}

export function checkpoint(
  lane: SourceLane,
  cursor: RangeCursor,
  droppedActivityRows: DroppedActivityRowEvidence,
): IntervalsIcuCheckpoint {
  return {
    kind: "checkpoint",
    watermark: { source: "intervals-icu", lane, value: compactCursor(cursor) },
    droppedActivityRows,
  };
}

export function nextCursor(
  cursor: RangeCursor,
  range: CursorRange,
  remaining: number,
  processedKey: string | null,
): RangeCursor {
  if (remaining > 0) return { ...cursor, last_key: processedKey };
  return advanceWindow({ ...cursor, last_key: processedKey }, range);
}

export async function fetchJson(
  requester: IntervalsRequester,
  endpoint: Parameters<IntervalsRequester["request"]>[0],
  request: HttpRequest,
): Promise<unknown> {
  return parseJsonResponse(await requester.request(endpoint, request));
}

export function rowInstant(epochSeconds: number): ArchiveInstant {
  return { epochSeconds };
}

export function settingsIdentity(row: Record<string, unknown>): string {
  if (typeof row.id !== "number" || !Number.isSafeInteger(row.id))
    throw new TypeError("sport setting id is invalid");
  const athleteId = nonempty(row.athlete_id, "sport setting athlete id");
  if (
    !Array.isArray(row.types) ||
    row.types.length === 0 ||
    row.types.some((type) => typeof type !== "string" || type.length === 0)
  )
    throw new TypeError("sport setting types are invalid");
  return canonicalJson([
    row.id,
    athleteId,
    row.types,
    nonempty(row.updated, "sport setting update"),
  ]);
}

export function settingEpoch(row: Record<string, unknown>): number {
  const milliseconds = typeof row.updated === "string" ? Date.parse(row.updated) : Number.NaN;
  return Number.isFinite(milliseconds) &&
    milliseconds >= 0 &&
    milliseconds % 1_000 === 0 &&
    Number.isSafeInteger(milliseconds / 1_000)
    ? milliseconds / 1_000
    : 0;
}

export function streamUrl(activityId: string): string {
  return endpointUrl(`/api/v1/activity/${encodeURIComponent(activityId)}/streams.json`, [
    ["types", "time"],
    ["types", "watts"],
    ["types", "heartrate"],
    ["types", "dfa_a1"],
    ["types", "artifacts"],
    ["includeDefaults", "false"],
  ]);
}

export function bulkUrl(athleteId: string, ids: readonly string[]): string {
  return endpointUrl(`/api/v1/athlete/${encodeURIComponent(athleteId)}/download-fit-files`, [
    ["power", "true"],
    ["hr", "true"],
    ...ids.map((id) => ["ids", id] as const),
  ]);
}

export function fitUrl(activityId: string): string {
  return endpointUrl(`/api/v1/activity/${encodeURIComponent(activityId)}/fit-file`);
}

export function hasNoFile(row: Readonly<Record<string, unknown>>): boolean {
  return (
    row.source === "MANUAL" ||
    ("file_type" in row && (row.file_type === null || row.file_type === ""))
  );
}
