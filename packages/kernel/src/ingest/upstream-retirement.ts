import { sortKeys } from "../store/canonical-json.js";
import type { SqlReadStore, SqlStore } from "../store/ports.js";
import { parseEnvelope } from "./source-ledger.js";
import type { SelectedSourceRow } from "./source-rows.js";

export interface UpstreamActivityWindow {
  readonly source: "intervals-icu";
  readonly oldest: string;
  readonly newest: string;
  readonly presentExternalIds: readonly string[];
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
// The athlete's verdict, note and plan match follow a ride to its new key.
const RIDE_REVIEW_TABLES = ["activity_review", "plan_workout_match"] as const;
// Reads of a ride's file and streams; a ride under a new key is read again.
const RIDE_READ_TABLES = ["ride_file_lap", "ride_file_read", "ride_stream_check"] as const;
const RIDE_STATE_TABLES = [...RIDE_READ_TABLES, ...RIDE_REVIEW_TABLES] as const;

function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function dateKey(date: string): number {
  return Number(date.replaceAll("-", ""));
}

export function validateUpstreamActivityWindow(window: UpstreamActivityWindow): void {
  if (
    window === null ||
    typeof window !== "object" ||
    window.source !== "intervals-icu" ||
    typeof window.oldest !== "string" ||
    typeof window.newest !== "string" ||
    !CIVIL_DATE.test(window.oldest) ||
    !CIVIL_DATE.test(window.newest) ||
    window.newest < window.oldest ||
    !Array.isArray(window.presentExternalIds) ||
    window.presentExternalIds.some((id) => typeof id !== "string" || id.length === 0) ||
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

export function planRetirement(
  window: UpstreamActivityWindow | null,
  rows: readonly SelectedSourceRow[],
  current: readonly RetirementRow[],
): RetirementPlan {
  const currentIds = new Set(current.map((row) => row.source_record_id));
  const retire: SelectedSourceRow[] = [];
  const restore: SelectedSourceRow[] = [];
  if (window !== null) {
    validateUpstreamActivityWindow(window);
    const present = new Set(window.presentExternalIds);
    const oldest = dateKey(window.oldest);
    const newest = dateKey(window.newest);
    for (const row of rows) {
      if (row.source !== window.source) continue;
      if (present.has(row.external_id)) {
        if (currentIds.has(row.id)) restore.push(row);
        continue;
      }
      const local = localDateKey(row);
      if (local !== null && local >= oldest && local <= newest && !currentIds.has(row.id)) {
        retire.push(row);
      }
    }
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
  window: UpstreamActivityWindow,
): Promise<void> {
  for (const row of plan.restore) {
    await store.run("DELETE FROM source_record_retirement WHERE source_record_id = ?", [row.id]);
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

// Which candidates each stored session holds, from the incremental cluster cache.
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

// A key no session has: 64 hex digits, like a session key.
function parkingKey(taken: Set<string>): string {
  for (let n = 1; ; n += 1) {
    const key = n.toString(16).padStart(64, "0");
    if (!taken.has(key)) {
      taken.add(key);
      return key;
    }
  }
}

async function moveReview(store: SqlStore, from: string, to: string): Promise<void> {
  for (const table of RIDE_REVIEW_TABLES) {
    await store.run(`UPDATE ${table} SET activity_id = ? WHERE activity_id = ?`, [to, from]);
  }
}

// After a reconcile's rebuild, by the candidates each reviewed key held before:
// - every candidate left: the verdict, note, plan match and reads go;
// - the candidates now share one other key that no ride keeps and no other key
//   moves to: the verdict, note and plan match move there, and the reads go;
// - otherwise (candidates split, two keys land on one, the key is kept, or the
//   candidates are unknown) the rows stay where they were, unless another ride
//   now has that key: then they leave it for a key no session has, so they
//   never show on that ride.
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
  const live = new Set([...after.values()].map((value) => value.session));
  const removed: string[] = [];
  const stays = new Set<string>();
  const targets = new Map<string, string | null>();
  for (const activityId of [...held].sort()) {
    const candidates = before.get(activityId);
    const now = new Set(candidates?.flatMap((id) => after.get(id)?.session ?? []) ?? []);
    const [next] = now;
    if (candidates === undefined || (now.size === 1 && next === activityId)) {
      stays.add(activityId);
    } else if (now.size === 0) {
      removed.push(activityId);
    } else {
      targets.set(activityId, now.size === 1 && next !== undefined ? next : null);
    }
  }
  const claims = new Map<string, number>();
  for (const next of targets.values()) {
    if (next !== null) claims.set(next, (claims.get(next) ?? 0) + 1);
  }
  const lands = (next: string | null): next is string =>
    next !== null && claims.get(next) === 1 && !stays.has(next);
  for (const activityId of removed) await clearRideState(store, activityId, RIDE_STATE_TABLES);
  const taken = new Set([...held, ...live]);
  const parked: (readonly [string, string])[] = [];
  for (const [from, next] of targets) {
    if (!lands(next) && !live.has(from)) continue;
    await clearRideState(store, from, RIDE_READ_TABLES);
    const parking = parkingKey(taken);
    await moveReview(store, from, parking);
    if (lands(next)) parked.push([parking, next]);
  }
  for (const [parking, next] of parked) await moveReview(store, parking, next);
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
