import { createDedupConfirmationRepository } from "../store/dedup-confirmation-repository.js";
import type { SqlStore } from "../store/ports.js";
import type { OrphanReport } from "./import-report.js";

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is absent`);
  return value;
}

export async function orphanReports(
  store: SqlStore,
  members: ReadonlySet<string>,
): Promise<OrphanReport[]> {
  const result: OrphanReport[] = [];
  const current = new Map<string, Set<string>>();
  const inventories = [
    [
      "workout",
      "workout_key",
      "SELECT workout_key FROM workout ORDER BY workout_key COLLATE BINARY ASC",
    ],
    [
      "session",
      "session_key",
      "SELECT session_key FROM session ORDER BY session_key COLLATE BINARY ASC",
    ],
    ["lap", "lap_key", "SELECT lap_key FROM lap ORDER BY lap_key COLLATE BINARY ASC"],
    [
      "swim_length",
      "length_key",
      "SELECT length_key FROM swim_length ORDER BY length_key COLLATE BINARY ASC",
    ],
    [
      "stream",
      "stream_key",
      "SELECT stream_key FROM stream ORDER BY stream_key COLLATE BINARY ASC",
    ],
    [
      "metric_snapshot",
      "snapshot_key",
      "SELECT snapshot_key FROM metric_snapshot ORDER BY snapshot_key COLLATE BINARY ASC",
    ],
    [
      "mean_max_cache",
      "mmax_key",
      "SELECT mmax_key FROM mean_max_cache ORDER BY mmax_key COLLATE BINARY ASC",
    ],
    [
      "repair_log",
      "repair_key",
      "SELECT repair_key FROM repair_log ORDER BY repair_key COLLATE BINARY ASC",
    ],
  ] as const;
  for (const [table, column, sql] of inventories)
    current.set(table, new Set((await store.all(sql)).map((row) => String(row[column]))));
  for (const row of await store.all(
    "SELECT id, target_length_key FROM stroke_correction_overlay ORDER BY id COLLATE BINARY ASC",
  )) {
    const key = String(row.target_length_key);
    if (!present(current.get("swim_length"), "swim length inventory").has(key))
      result.push({
        id: String(row.id),
        target_kind: "stroke_correction_overlay:swim_length",
        target_key: key,
        reason: "target_missing_after_rekey",
      });
  }
  for (const row of await store.all(
    "SELECT id, target_session_key FROM pool_size_correction_overlay ORDER BY id COLLATE BINARY ASC",
  )) {
    const key = String(row.target_session_key);
    if (!present(current.get("session"), "session inventory").has(key))
      result.push({
        id: String(row.id),
        target_kind: "pool_size_correction_overlay:session",
        target_key: key,
        reason: "target_missing_after_rekey",
      });
  }
  for (const row of await store.all(
    "SELECT id, target_table, target_key FROM field_merge_override_overlay ORDER BY id COLLATE BINARY ASC",
  )) {
    const table = String(row.target_table),
      key = String(row.target_key),
      inventory = current.get(table);
    if (inventory === undefined)
      result.push({
        id: String(row.id),
        target_kind: `field_merge_override_overlay:${table}`,
        target_key: key,
        reason: "unsupported_target_kind",
      });
    else if (!inventory.has(key))
      result.push({
        id: String(row.id),
        target_kind: `field_merge_override_overlay:${table}`,
        target_key: key,
        reason: "target_missing_after_rekey",
      });
  }
  for (const row of await createDedupConfirmationRepository(store).readAll()) {
    for (const member of [row.member_a, row.member_b])
      if (!members.has(member)) {
        result.push({
          id: row.id,
          target_kind: "dedup_confirmation:member",
          target_key: member,
          reason: "confirmation_member_missing",
        });
      }
  }
  const unique = new Map(
    result.map((row) => [
      `${row.id}\u0000${row.target_kind}\u0000${row.target_key}\u0000${row.reason}`,
      row,
    ]),
  );
  return [...unique.values()].sort(
    (a, b) =>
      compareText(a.target_kind, b.target_kind) ||
      compareText(a.target_key, b.target_key) ||
      compareText(a.id, b.id),
  );
}
