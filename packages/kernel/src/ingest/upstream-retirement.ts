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
const RIDE_STATE_TABLES = [
  "ride_file_lap",
  "ride_file_read",
  "ride_stream_check",
  "activity_review",
  "plan_workout_match",
] as const;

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

export async function readSessionKeys(store: Pick<SqlReadStore, "all">): Promise<Set<string>> {
  return new Set(
    (await store.all("SELECT session_key FROM session")).map((row) => String(row.session_key)),
  );
}

export async function clearVanishedRidesInTransaction(
  store: SqlStore,
  before: ReadonlySet<string>,
): Promise<void> {
  const after = await readSessionKeys(store);
  for (const activityId of before) {
    if (after.has(activityId)) continue;
    for (const table of RIDE_STATE_TABLES) {
      await store.run(`DELETE FROM ${table} WHERE activity_id = ?`, [activityId]);
    }
  }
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
