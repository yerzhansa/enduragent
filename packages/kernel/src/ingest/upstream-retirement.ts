import { sortKeys } from "../store/canonical-json.js";
import type { SqlReadStore, SqlStore } from "../store/ports.js";
import type { ImportBatch } from "./import-report.js";
import { parseEnvelope } from "./source-ledger.js";
import type { SelectedSourceRow } from "./source-rows.js";
import { moveMatchesToRideDaysInTransaction } from "./stored-ride-day.js";

export interface UpstreamActivityList {
  readonly source: "intervals-icu";
  readonly oldest: string;
  readonly newest: string;
  readonly presentExternalIds: readonly string[];
}

export interface UpstreamActivityWindow extends UpstreamActivityList {
  readonly deletedExternalIds: readonly string[];
  readonly retiredAtMs: number;
}

export interface UpstreamActivityWindowResult {
  readonly retired: readonly string[];
  readonly restored: readonly string[];
  readonly rebuilt: boolean;
}

export interface RetirementRow {
  readonly source_record_id: string;
  readonly window_oldest: string;
  readonly window_newest: string;
  readonly retired_at_ms: number;
}

export interface RetirementPlan {
  readonly retiredIds: ReadonlySet<string>;
  readonly retiredExternalIds: ReadonlySet<string>;
  readonly retire: readonly SelectedSourceRow[];
  readonly restore: readonly SelectedSourceRow[];
}

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const RIDE_REVIEW_TABLES = ["activity_review", "plan_workout_match"] as const;
const RIDE_READ_TABLES = [
  "ride_file_lap",
  "ride_file_read",
  "ride_interval_read",
  "ride_stream_check",
] as const;
const RIDE_STATE_TABLES = [...RIDE_READ_TABLES, ...RIDE_REVIEW_TABLES] as const;

function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function dateKey(date: string): number {
  return Number(date.replaceAll("-", ""));
}

function externalIds(value: unknown): boolean {
  return Array.isArray(value) && value.every((id) => typeof id === "string" && id.length > 0);
}

function validUpstreamActivityList(list: UpstreamActivityList): boolean {
  return (
    list !== null &&
    typeof list === "object" &&
    list.source === "intervals-icu" &&
    typeof list.oldest === "string" &&
    typeof list.newest === "string" &&
    CIVIL_DATE.test(list.oldest) &&
    CIVIL_DATE.test(list.newest) &&
    list.newest >= list.oldest &&
    externalIds(list.presentExternalIds)
  );
}

export function validateUpstreamActivityWindow(window: UpstreamActivityWindow): void {
  if (
    !validUpstreamActivityList(window) ||
    !externalIds(window.deletedExternalIds) ||
    !Number.isSafeInteger(window.retiredAtMs) ||
    window.retiredAtMs < 0
  ) {
    throw new TypeError("upstream activity window is invalid");
  }
}

function retirementRow(row: Record<string, unknown>): RetirementRow {
  const { source_record_id, window_oldest, window_newest, retired_at_ms } = row;
  if (
    typeof source_record_id !== "string" ||
    typeof window_oldest !== "string" ||
    typeof window_newest !== "string" ||
    typeof retired_at_ms !== "number"
  ) {
    throw new TypeError("source record retirement row is invalid");
  }
  return { source_record_id, window_oldest, window_newest, retired_at_ms };
}

export async function readRetirementRows(
  store: Pick<SqlReadStore, "all">,
): Promise<readonly RetirementRow[]> {
  return (
    await store.all(`SELECT source_record_id, window_oldest, window_newest, retired_at_ms
FROM source_record_retirement
ORDER BY source_record_id COLLATE BINARY ASC`)
  ).map(retirementRow);
}

export async function readRetiredExternalIds(
  store: Pick<SqlReadStore, "all">,
): Promise<ReadonlySet<string>> {
  const rows = await store.all(`SELECT sr.external_id
FROM source_record_retirement AS retired
JOIN source_record AS sr ON sr.id = retired.source_record_id
WHERE sr.source = 'intervals-icu'`);
  return new Set(rows.map((row) => String(row.external_id)));
}

function localDateKey(row: SelectedSourceRow): number | null {
  const value = parseEnvelope(row.payload_json).concerns["session.local_date_key"];
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

export function missingFromList(
  list: UpstreamActivityList,
  rows: readonly SelectedSourceRow[],
  current: readonly RetirementRow[],
): readonly SelectedSourceRow[] {
  if (!validUpstreamActivityList(list)) throw new TypeError("upstream activity list is invalid");
  const retired = new Set(current.map((row) => row.source_record_id));
  const listed = new Set(list.presentExternalIds);
  const oldest = dateKey(list.oldest);
  const newest = dateKey(list.newest);
  return rows.filter((row) => {
    if (row.source !== list.source || retired.has(row.id) || listed.has(row.external_id)) {
      return false;
    }
    const local = localDateKey(row);
    return local !== null && local >= oldest && local <= newest;
  });
}

export function planRetirement(
  window: UpstreamActivityWindow | null,
  rows: readonly SelectedSourceRow[],
  current: readonly RetirementRow[],
  answeredExternalIds: ReadonlySet<string> = new Set(),
): RetirementPlan {
  const currentIds = new Set(current.map((row) => row.source_record_id));
  const restore: SelectedSourceRow[] = [];
  const present = new Set([...answeredExternalIds, ...(window?.presentExternalIds ?? [])]);
  for (const row of rows) {
    if (row.source === "intervals-icu" && present.has(row.external_id) && currentIds.has(row.id)) {
      restore.push(row);
    }
  }
  let retire: readonly SelectedSourceRow[] = [];
  if (window !== null) {
    validateUpstreamActivityWindow(window);
    const deleted = new Set(window.deletedExternalIds);
    retire = missingFromList(window, rows, current).filter((row) => deleted.has(row.external_id));
  }
  const retiredIds = new Set(currentIds);
  for (const row of restore) retiredIds.delete(row.id);
  for (const row of retire) retiredIds.add(row.id);
  const retiredExternalIds = new Set(
    rows.filter((row) => retiredIds.has(row.id)).map((row) => row.external_id),
  );
  return { retiredIds, retiredExternalIds, retire, restore };
}

export function retirementChanges(plan: RetirementPlan): boolean {
  return plan.retire.length + plan.restore.length > 0;
}

export async function readRetiredRawFiles(
  store: Pick<SqlReadStore, "all">,
  retiredExternalIds: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const rows = await store.all(`SELECT archive_address, external_id
FROM source_artifact
WHERE source = 'intervals-icu' AND lane = 'bulk-fit' AND artifact_kind = 'raw_file'
ORDER BY archive_address COLLATE BINARY ASC, external_id COLLATE BINARY ASC`);
  const everyIdRetired = new Map<string, boolean>();
  for (const row of rows) {
    const address = String(row.archive_address);
    const retired = retiredExternalIds.has(String(row.external_id));
    everyIdRetired.set(address, (everyIdRetired.get(address) ?? true) && retired);
  }
  return new Set([...everyIdRetired].filter(([, retired]) => retired).map(([address]) => address));
}

export function retirementState(
  rows: readonly RetirementRow[],
  retiredRawFiles: ReadonlySet<string>,
): string {
  return canonical({ rows, raw: [...retiredRawFiles].sort() });
}

export async function writeRetirementInTransaction(
  store: SqlStore,
  plan: RetirementPlan,
  window: UpstreamActivityWindow | null,
): Promise<void> {
  for (const row of plan.restore) {
    await store.run("DELETE FROM source_record_retirement WHERE source_record_id = ?", [row.id]);
  }
  if (window === null) {
    if (plan.retire.length > 0)
      throw new Error("a retirement needs the window it was missing from");
    return;
  }
  for (const row of plan.retire) {
    await store.run(
      `INSERT INTO source_record_retirement (
  source_record_id, window_oldest, window_newest, retired_at_ms
) VALUES (?, ?, ?, ?)`,
      [row.id, window.oldest, window.newest, window.retiredAtMs],
    );
  }
}

type HashKey = (fields: readonly (string | number)[]) => Promise<string>;

function clusterSessions(json: string): readonly { candidates: string[]; seq: number }[] {
  const topology: unknown = JSON.parse(json);
  const sessions: unknown =
    topology !== null && typeof topology === "object" && "sessions" in topology
      ? topology.sessions
      : undefined;
  if (!Array.isArray(sessions)) throw new TypeError("cluster topology is invalid");
  return sessions.map((session: unknown) => {
    if (
      session === null ||
      typeof session !== "object" ||
      !("candidate_ids" in session) ||
      !("session_seq" in session) ||
      !Array.isArray(session.candidate_ids) ||
      !session.candidate_ids.every((id: unknown) => typeof id === "string") ||
      !Number.isSafeInteger(session.session_seq)
    ) {
      throw new TypeError("cluster topology session is invalid");
    }
    return { candidates: session.candidate_ids as string[], seq: Number(session.session_seq) };
  });
}

export async function readSessionCandidates(
  store: Pick<SqlReadStore, "all">,
  hashKey: HashKey,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const result = new Map<string, readonly string[]>();
  const rows = await store.all(`SELECT workout_key, topology_signature_json
FROM ingest_cluster_state
ORDER BY cluster_id COLLATE BINARY ASC`);
  for (const row of rows) {
    for (const session of clusterSessions(String(row.topology_signature_json))) {
      const key = await hashKey(["session", String(row.workout_key), session.seq]);
      result.set(key, session.candidates);
    }
  }
  return result;
}

async function clearRideState(
  store: SqlStore,
  activityId: string,
  tables: readonly string[],
): Promise<void> {
  for (const table of tables) {
    await store.run(`DELETE FROM ${table} WHERE activity_id = ?`, [activityId]);
  }
}

function parkingKey(taken: Set<string>): string {
  for (let n = 1; ; n += 1) {
    const key = n.toString(16).padStart(64, "0");
    if (!taken.has(key)) {
      taken.add(key);
      return key;
    }
  }
}

async function moveRows(
  store: SqlStore,
  from: string,
  to: string,
  tables: readonly string[],
): Promise<void> {
  for (const table of tables) {
    await store.run(`UPDATE ${table} SET activity_id = ? WHERE activity_id = ?`, [to, from]);
  }
}

interface ParkedReview {
  readonly origin: string;
  readonly candidates: readonly string[];
  readonly updatedAtMs: number;
}

async function readParkedReviews(
  store: Pick<SqlReadStore, "all">,
): Promise<ReadonlyMap<string, ParkedReview>> {
  const parked = new Map<string, ParkedReview>();
  for (const row of await store.all(`SELECT p.parking_key, p.origin_key, p.candidate_ids_json,
  COALESCE(r.updated_at_ms, 0) AS updated_at_ms
FROM parked_ride_review AS p
LEFT JOIN activity_review AS r ON r.activity_id = p.parking_key
ORDER BY p.parking_key COLLATE BINARY ASC`)) {
    const candidates: unknown = JSON.parse(String(row.candidate_ids_json));
    if (!Array.isArray(candidates) || !candidates.every((id) => typeof id === "string")) {
      throw new TypeError("parked ride review is invalid");
    }
    parked.set(String(row.parking_key), {
      origin: String(row.origin_key),
      candidates,
      updatedAtMs: Number(row.updated_at_ms),
    });
  }
  return parked;
}

async function readReviewsWithText(store: Pick<SqlReadStore, "all">): Promise<ReadonlySet<string>> {
  const rows = await store.all(`SELECT activity_id FROM activity_review
WHERE note IS NOT NULL OR verdict_text IS NOT NULL OR earlier_text IS NOT NULL`);
  return new Set(rows.map((row) => String(row.activity_id)));
}

function landingParkedReviews(
  parked: ReadonlyMap<string, ParkedReview>,
  after: ReadonlyMap<string, { readonly session: string }>,
  occupied: ReadonlySet<string>,
  withText: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const latest = new Map<string, readonly [string, ParkedReview]>();
  for (const [parking, review] of parked) {
    const next = rideTarget(review.origin, review.candidates, after);
    if (next === null || occupied.has(next) || !withText.has(parking)) continue;
    const held = latest.get(next);
    if (held === undefined || review.updatedAtMs > held[1].updatedAtMs) {
      latest.set(next, [parking, review]);
    }
  }
  return new Map([...latest].map(([next, [parking]]) => [parking, next]));
}

async function parkRide(
  store: SqlStore,
  activityId: string,
  candidates: readonly string[],
  taken: Set<string>,
  withText: ReadonlySet<string>,
): Promise<void> {
  await clearRideState(store, activityId, [...RIDE_READ_TABLES, "plan_workout_match"]);
  if (!withText.has(activityId)) {
    await clearRideState(store, activityId, ["activity_review"]);
    return;
  }
  const parking = parkingKey(taken);
  await moveRows(store, activityId, parking, ["activity_review"]);
  await store.run(
    "INSERT INTO parked_ride_review (parking_key, origin_key, candidate_ids_json) VALUES (?, ?, ?)",
    [parking, activityId, JSON.stringify([...candidates].sort())],
  );
}

function rideTarget(
  origin: string,
  candidates: readonly string[],
  after: ReadonlyMap<string, { readonly session: string }>,
): string | null {
  const now = new Set(candidates.flatMap((id) => after.get(id)?.session ?? []));
  if (now.has(origin)) return origin;
  const [only] = now;
  return now.size === 1 && only !== undefined ? only : null;
}

export async function settleRideStateInTransaction(
  store: SqlStore,
  before: ReadonlyMap<string, readonly string[]>,
  after: ReadonlyMap<string, { readonly session: string }>,
): Promise<void> {
  const held = new Set<string>();
  for (const table of RIDE_STATE_TABLES) {
    for (const row of await store.all(`SELECT DISTINCT activity_id FROM ${table}`)) {
      held.add(String(row.activity_id));
    }
  }
  const parked = await readParkedReviews(store);
  if (held.size === 0 && parked.size === 0) return;
  const live = new Set([...after.values()].map((value) => value.session));
  const stays = new Set<string>();
  const unknown = new Set<string>();
  const parks: string[] = [];
  const targets = new Map<string, string>();
  for (const activityId of [...held].sort()) {
    if (parked.has(activityId)) continue;
    const candidates = before.get(activityId);
    if (candidates === undefined) {
      unknown.add(activityId);
      continue;
    }
    const next = rideTarget(activityId, candidates, after);
    if (next === activityId) stays.add(activityId);
    else if (next === null) parks.push(activityId);
    else targets.set(activityId, next);
  }
  const claims = new Map<string, number>();
  for (const next of targets.values()) claims.set(next, (claims.get(next) ?? 0) + 1);
  const lands = (next: string) => claims.get(next) === 1 && !stays.has(next);
  const withText = await readReviewsWithText(store);
  const occupied = new Set([...stays, ...unknown].filter((id) => withText.has(id)));
  for (const [from, next] of targets) if (withText.has(from)) occupied.add(next);
  const taken = new Set([...held, ...live, ...parked.keys()]);
  for (const activityId of parks) {
    await parkRide(store, activityId, before.get(activityId) ?? [], taken, withText);
  }
  const landing: (readonly [string, string])[] = [];
  for (const [from, next] of targets) {
    if (!lands(next)) {
      await parkRide(store, from, before.get(from) ?? [], taken, withText);
    } else {
      await clearRideState(store, from, RIDE_READ_TABLES);
      const lifted = parkingKey(taken);
      await moveRows(store, from, lifted, RIDE_REVIEW_TABLES);
      landing.push([lifted, next]);
    }
  }
  for (const [, next] of landing) {
    if (unknown.has(next)) await parkRide(store, next, [], taken, withText);
  }
  for (const [from, next] of landing) await moveRows(store, from, next, RIDE_REVIEW_TABLES);
  for (const [parking, next] of landingParkedReviews(parked, after, occupied, withText)) {
    await store.run("DELETE FROM parked_ride_review WHERE parking_key = ?", [parking]);
    if (unknown.has(next)) await clearRideState(store, next, RIDE_READ_TABLES);
    await clearRideState(store, next, ["activity_review"]);
    await moveRows(store, parking, next, ["activity_review"]);
  }
  await moveMatchesToRideDaysInTransaction(store);
}

export async function holdsRideState(store: Pick<SqlReadStore, "get">): Promise<boolean> {
  const tables = [...RIDE_STATE_TABLES, "parked_ride_review"];
  const row = await store.get(
    `SELECT ${tables.map((table) => `EXISTS (SELECT 1 FROM ${table})`).join(" OR ")} AS held`,
  );
  return row?.held === 1;
}

export function invertSessionCandidates(
  sessions: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, { readonly session: string }> {
  const result = new Map<string, { readonly session: string }>();
  for (const [session, candidates] of sessions) {
    for (const candidate of candidates) result.set(candidate, { session });
  }
  return result;
}

export function retirementResult(
  plan: RetirementPlan,
  rebuilt: boolean,
): UpstreamActivityWindowResult {
  return {
    retired: plan.retire.map((row) => row.external_id).sort(),
    restored: plan.restore.map((row) => row.external_id).sort(),
    rebuilt,
  };
}

export function answeredExternalIds(batch: ImportBatch): ReadonlySet<string> {
  return new Set([
    ...batch.platform_records.map((record) => String(record.activity_id)),
    ...batch.files.flatMap((file) =>
      file.source_evidence === undefined ? [] : [file.source_evidence.entry.externalId],
    ),
  ]);
}
