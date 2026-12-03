import { assertValidAddress } from "../archive/paths.js";
import { sortKeys } from "../store/canonical-json.js";
import type { RawFileRow, Row, SourceRecordRow, SqlReadStore, SqlStore } from "../store/ports.js";
import {
  DEFAULT_REPAIR_FIXER_SETTINGS,
  REPAIR_FIXERS,
  normalizeRepairFixerSettings,
  type RepairFixer,
  type RepairFixerSettings,
} from "./repair/types.js";

function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function integer(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError(`invalid ${name}`);
  return value;
}

function string(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`invalid ${name}`);
  return value;
}

export function rawRow(row: Row): RawFileRow {
  const sha256 = string(row.sha256, "raw SHA");
  assertValidAddress(sha256);
  const path = string(row.path, "raw path");
  const ext = row.ext;
  if (ext !== "fit" && ext !== "tcx" && ext !== "gpx") throw new TypeError("invalid raw extension");
  const bytes = integer(row.bytes, "raw byte count");
  const nullableInteger = (value: unknown): number | null =>
    value === null ? null : integer(value, "raw identity integer");
  const nullableString = (value: unknown): string | null =>
    value === null ? null : string(value, "raw identity string");
  return {
    sha256,
    path,
    ext,
    bytes,
    file_id_serial: nullableInteger(row.file_id_serial),
    file_id_time_created_utc: nullableInteger(row.file_id_time_created_utc),
    manufacturer: nullableString(row.manufacturer),
    product: nullableString(row.product),
  };
}

function sourceRow(row: Row): SourceRecordRow {
  return {
    id: string(row.id, "source id"),
    workout_key: row.workout_key === null ? null : string(row.workout_key, "source workout key"),
    session_key: row.session_key === null ? null : string(row.session_key, "source session key"),
    source: string(row.source, "source"),
    external_id: string(row.external_id, "source external id"),
    raw_sha256: row.raw_sha256 === null ? null : string(row.raw_sha256, "source raw SHA"),
    quality_rank: integer(row.quality_rank, "source quality rank"),
    payload_json: string(row.payload_json, "source payload"),
  };
}

export interface SelectedSourceRow extends SourceRecordRow {
  readonly revision_id: string;
  readonly artifact_key: string | null;
  readonly archive_address: string | null;
  readonly archive_rel_path: string | null;
  readonly archive_epoch_s: number | null;
}

function selectedSourceRow(row: Row): SelectedSourceRow {
  const source = sourceRow(row);
  const artifactKey =
    row.artifact_key === null ? null : string(row.artifact_key, "source artifact key");
  const revisionId =
    artifactKey === null && (row.revision_id === undefined || row.revision_id === null)
      ? source.id
      : string(row.revision_id, "source revision id");
  const archiveAddress =
    row.archive_address === undefined || row.archive_address === null
      ? null
      : string(row.archive_address, "source archive address");
  const archiveRelPath =
    row.archive_rel_path === null ? null : string(row.archive_rel_path, "source archive path");
  const archiveEpoch =
    row.archive_epoch_s === null ? null : integer(row.archive_epoch_s, "source archive epoch");
  if (artifactKey === null) {
    if (archiveAddress !== null || archiveRelPath !== null || archiveEpoch !== null)
      throw new TypeError("invalid legacy source archive evidence");
  } else if (archiveAddress === null || archiveRelPath === null || archiveEpoch === null)
    throw new TypeError("incomplete source archive evidence");
  return {
    ...source,
    revision_id: revisionId,
    artifact_key: artifactKey,
    archive_address: archiveAddress,
    archive_rel_path: archiveRelPath,
    archive_epoch_s: archiveEpoch,
  };
}

const SELECTED_ACTIVITY_SOURCE_SQL = `SELECT
  sr.id, sr.workout_key, sr.session_key, sr.source, sr.external_id,
  c.revision_id, r.raw_sha256, r.quality_rank, r.payload_json,
  r.artifact_key, a.archive_address, a.archive_rel_path, a.archive_epoch_s
FROM source_record AS sr
JOIN source_record_current AS c ON c.source_record_id = sr.id
JOIN source_record_revision AS r
  ON r.source_record_id = c.source_record_id AND r.revision_id = c.revision_id
LEFT JOIN source_artifact AS a ON a.artifact_key = r.artifact_key
WHERE sr.source = ? AND (a.lane = ? OR r.artifact_key IS NULL)
ORDER BY sr.id`;

export async function readSelectedSourceRows(
  store: Pick<SqlReadStore, "get" | "all">,
  selection: { source: string; lane: "activities" } = {
    source: "intervals-icu",
    lane: "activities",
  },
): Promise<SelectedSourceRow[]> {
  return (await store.all(SELECTED_ACTIVITY_SOURCE_SQL, [selection.source, selection.lane])).map(
    selectedSourceRow,
  );
}

export interface SelectedGenericRow {
  readonly source_record_id: string;
  readonly external_id: string;
  readonly revision_id: string;
  readonly payload_json: string;
  readonly artifact_key: string;
  readonly archive_address: string;
  readonly archive_rel_path: string;
  readonly archive_epoch_s: number;
}

export interface SourceArtifactRow {
  readonly artifact_key: string;
  readonly source: string;
  readonly lane: "wellness";
  readonly external_id: string;
  readonly archive_address: string;
  readonly archive_rel_path: string;
  readonly archive_epoch_s: number;
}

function selectedGenericRow(row: Row): SelectedGenericRow {
  return {
    source_record_id: string(row.source_record_id, "generic source record id"),
    external_id: string(row.external_id, "generic external id"),
    revision_id: string(row.revision_id, "generic revision id"),
    payload_json: string(row.payload_json, "generic payload"),
    artifact_key: string(row.artifact_key, "generic artifact key"),
    archive_address: string(row.archive_address, "generic archive address"),
    archive_rel_path: string(row.archive_rel_path, "generic archive path"),
    archive_epoch_s: integer(row.archive_epoch_s, "generic archive epoch"),
  };
}

export async function readSelectedGenericRows(
  store: Pick<SqlReadStore, "get" | "all">,
  selection: { source: string; lane: "streams" | "settings" },
): Promise<SelectedGenericRow[]> {
  const rows = await store.all(
    `SELECT sr.id AS source_record_id, sr.external_id,
       c.revision_id, r.payload_json, r.artifact_key,
       a.archive_address, a.archive_rel_path, a.archive_epoch_s
FROM source_record AS sr
JOIN source_record_current AS c ON c.source_record_id = sr.id
JOIN source_record_revision AS r
  ON r.source_record_id = c.source_record_id AND r.revision_id = c.revision_id
JOIN source_artifact AS a ON a.artifact_key = r.artifact_key
WHERE sr.source = ? AND a.lane = ?
ORDER BY sr.id`,
    [selection.source, selection.lane],
  );
  return rows.map(selectedGenericRow);
}

export async function readSourceArtifactRows(
  store: Pick<SqlReadStore, "get" | "all">,
  selection: { source: string; lane: "wellness" },
): Promise<SourceArtifactRow[]> {
  const rows = await store.all(
    `SELECT artifact_key, source, lane, external_id, archive_address,
       archive_rel_path, archive_epoch_s
FROM source_artifact
WHERE source = ? AND lane = ?
ORDER BY artifact_key`,
    [selection.source, selection.lane],
  );
  return rows.map((row) => {
    if (row.lane !== "wellness") throw new TypeError("source artifact lane is invalid");
    return {
      artifact_key: string(row.artifact_key, "source artifact key"),
      source: string(row.source, "source artifact source"),
      lane: row.lane,
      external_id: string(row.external_id, "source artifact external id"),
      archive_address: string(row.archive_address, "source artifact address"),
      archive_rel_path: string(row.archive_rel_path, "source artifact path"),
      archive_epoch_s: integer(row.archive_epoch_s, "source artifact epoch"),
    };
  });
}

export function sourcePresentationRow(row: SelectedSourceRow): SourceRecordRow {
  return {
    id: row.id,
    workout_key: row.workout_key,
    session_key: row.session_key,
    source: row.source,
    external_id: row.external_id,
    raw_sha256: row.raw_sha256,
    quality_rank: row.quality_rank,
    payload_json: row.payload_json,
  };
}

export async function readSourceRevisionState(store: SqlStore): Promise<readonly Row[]> {
  return store.all(`SELECT
  sr.id, sr.source, sr.external_id, sr.workout_key, sr.session_key,
  c.revision_id AS current_revision_id,
  r.revision_id, r.artifact_key, r.raw_sha256, r.quality_rank, r.payload_json,
  a.lane AS artifact_lane, a.archive_address, a.archive_rel_path, a.archive_epoch_s
FROM source_record AS sr
LEFT JOIN source_record_current AS c ON c.source_record_id = sr.id
LEFT JOIN source_record_revision AS r ON r.source_record_id = sr.id
LEFT JOIN source_artifact AS a ON a.artifact_key = r.artifact_key
WHERE sr.source = 'intervals-icu'
ORDER BY sr.id COLLATE BINARY ASC, r.revision_id COLLATE BINARY ASC`);
}

interface RepairFixerSettingsRow {
  readonly fixer: RepairFixer;
  readonly enabled: 1;
}

export interface RepairFixerSettingsSnapshot {
  readonly rows: readonly RepairFixerSettingsRow[];
  readonly settings: RepairFixerSettings;
  readonly canonicalRows: string;
}

export async function readRepairFixerSettingsSnapshot(
  store: SqlStore,
): Promise<RepairFixerSettingsSnapshot> {
  const selected = await store.all(`SELECT fixer, enabled
FROM repair_fixer_settings
ORDER BY fixer COLLATE BINARY ASC`);
  if (selected.length > REPAIR_FIXERS.length) {
    throw new TypeError("invalid repair fixer settings row");
  }
  const mutableSettings: Record<RepairFixer, boolean> = {
    ...DEFAULT_REPAIR_FIXER_SETTINGS,
  };
  const seen = new Set<RepairFixer>();
  const rows: RepairFixerSettingsRow[] = [];
  for (const row of selected) {
    const fixer = row.fixer;
    if (
      typeof fixer !== "string" ||
      !REPAIR_FIXERS.includes(fixer as RepairFixer) ||
      row.enabled !== 1 ||
      seen.has(fixer as RepairFixer)
    ) {
      throw new TypeError("invalid repair fixer settings row");
    }
    const validFixer = fixer as RepairFixer;
    seen.add(validFixer);
    mutableSettings[validFixer] = true;
    rows.push(Object.freeze({ fixer: validFixer, enabled: 1 }));
  }
  const frozenRows = Object.freeze(rows);
  const settings = normalizeRepairFixerSettings(mutableSettings);
  return Object.freeze({ rows: frozenRows, settings, canonicalRows: canonical(frozenRows) });
}

export async function readRepairFixerSettings(store: SqlStore): Promise<RepairFixerSettings> {
  return (await readRepairFixerSettingsSnapshot(store)).settings;
}
