import type { Row, SqlReadStore, SqlValue } from "../store/ports.js";
import { CoachTimelineInvariantError } from "./repository.js";
import { COACH_TIMELINE_CHAT_ID, type CoachTimelinePosition } from "./types.js";

export type CoachTimelineSearchMode = "phrase" | "all-terms";
export type CoachTimelineSearchEngine = "fts" | "like";

export interface CoachTimelineSearchQuery {
  readonly terms: readonly string[];
  readonly mode: CoachTimelineSearchMode;
  readonly engine: CoachTimelineSearchEngine;
  readonly fromDay?: string;
  readonly toDay?: string;
}

export type CoachTimelineSearchWindow =
  | { readonly kind: "latest" }
  | { readonly kind: "earliest" }
  | { readonly kind: "before"; readonly position: CoachTimelinePosition }
  | { readonly kind: "after"; readonly position: CoachTimelinePosition };

export interface CoachTimelineSearchHit extends CoachTimelinePosition {
  readonly localDay: string;
}

export interface CoachTimelineSearchText {
  readonly seq: number;
  readonly localDay: string;
  readonly displayJson: string;
}

export interface CoachTimelineSearchSupport {
  readonly sqliteVersion: string;
  readonly fts: boolean;
}

export interface CoachTimelineSearchRepository {
  readSupport(): Promise<CoachTimelineSearchSupport>;
  countHits(query: CoachTimelineSearchQuery, before?: CoachTimelinePosition): Promise<number>;
  readHits(
    query: CoachTimelineSearchQuery,
    window: CoachTimelineSearchWindow,
    limit: number,
  ): Promise<CoachTimelineSearchHit[]>;
  readTexts(seqs: readonly number[]): Promise<CoachTimelineSearchText[]>;
  readDays(fromDay: string, beforeDay: string): Promise<string[]>;
  readFirstDay(): Promise<string | undefined>;
}

const TERM = /^[\p{L}\p{N}]+$/u;
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const CONTENTLESS_DELETE_VERSION = [3, 43, 0] as const;
const NOT_ERASED =
  "NOT EXISTS (SELECT 1 FROM coach_timeline_erasure AS erasure WHERE entry.seq <= erasure.through_seq AND entry.occurred_at_ms < erasure.before_ms)";

function count(row: Row | undefined, column: string): number {
  const value = row?.[column];
  const number = typeof value === "bigint" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isSafeInteger(number)) {
    throw new CoachTimelineInvariantError(`column_${column}`);
  }
  return number;
}

function hitOf(row: Row): CoachTimelineSearchHit {
  const localDay = row.local_day;
  if (typeof localDay !== "string") throw new CoachTimelineInvariantError("column_local_day");
  return { seq: count(row, "seq"), occurredAtMs: count(row, "occurred_at_ms"), localDay };
}

function atLeast(version: string, minimum: readonly number[]): boolean {
  const parts = version.split(".").map(Number);
  for (const [index, required] of minimum.entries()) {
    const part = parts[index] ?? 0;
    if (part !== required) return part > required;
  }
  return true;
}

function matching(query: CoachTimelineSearchQuery): {
  from: string;
  where: string[];
  params: SqlValue[];
} {
  const terms = query.terms;
  if (terms.length === 0 || !terms.every((term) => TERM.test(term))) {
    throw new CoachTimelineInvariantError("search_terms");
  }
  const days = [query.fromDay, query.toDay].filter((day) => day !== undefined);
  if (!days.every((day) => LOCAL_DAY.test(day)))
    throw new CoachTimelineInvariantError("search_day");
  const where = [`entry.chat_id = ?`, NOT_ERASED];
  const params: SqlValue[] = [];
  let from: string;
  if (query.engine === "fts") {
    from = "coach_timeline_fts AS fts JOIN coach_timeline_entry AS entry ON entry.seq = fts.rowid";
    where.unshift("coach_timeline_fts MATCH ?");
    params.push(
      query.mode === "phrase"
        ? `"${terms.join(" ")}"*`
        : terms.map((term) => `"${term}"*`).join(" AND "),
    );
  } else {
    from =
      "coach_timeline_search_text AS search JOIN coach_timeline_entry AS entry ON entry.seq = search.seq";
    const patterns =
      query.mode === "phrase" ? [`%${terms.join("%")}%`] : terms.map((term) => `%${term}%`);
    where.unshift(...patterns.map(() => "search.text LIKE ?"));
    params.push(...patterns);
  }
  params.push(COACH_TIMELINE_CHAT_ID);
  if (query.fromDay !== undefined) {
    where.push("entry.local_day >= ?");
    params.push(query.fromDay);
  }
  if (query.toDay !== undefined) {
    where.push("entry.local_day <= ?");
    params.push(query.toDay);
  }
  return { from, where, params };
}

export function createCoachTimelineSearchRepository(
  store: SqlReadStore,
): CoachTimelineSearchRepository {
  return {
    async readSupport() {
      const row = await store.get(
        "SELECT sqlite_version() AS version, sqlite_compileoption_used('ENABLE_FTS5') AS fts5, EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'coach_timeline_fts') AS fts_table",
      );
      const version = row?.version;
      if (typeof version !== "string") return { sqliteVersion: "unknown", fts: false };
      return {
        sqliteVersion: version,
        fts:
          count(row, "fts5") === 1 &&
          count(row, "fts_table") === 1 &&
          atLeast(version, CONTENTLESS_DELETE_VERSION),
      };
    },

    async countHits(query, before) {
      const { from, where, params } = matching(query);
      if (before !== undefined) {
        where.push("(entry.occurred_at_ms, entry.seq) < (?, ?)");
        params.push(before.occurredAtMs, before.seq);
      }
      const row = await store.get(
        `SELECT COUNT(*) AS count FROM ${from} WHERE ${where.join(" AND ")}`,
        params,
      );
      return count(row, "count");
    },

    async readHits(query, window, limit) {
      const { from, where, params } = matching(query);
      const descending = window.kind === "latest" || window.kind === "before";
      if (window.kind === "before" || window.kind === "after") {
        where.push(
          `(entry.occurred_at_ms, entry.seq) ${window.kind === "before" ? "<" : ">"} (?, ?)`,
        );
        params.push(window.position.occurredAtMs, window.position.seq);
      }
      const order = descending ? "DESC" : "ASC";
      const rows = await store.all(
        `SELECT entry.seq AS seq, entry.occurred_at_ms AS occurred_at_ms, entry.local_day AS local_day FROM ${from} WHERE ${where.join(" AND ")} ORDER BY entry.occurred_at_ms ${order}, entry.seq ${order} LIMIT ?`,
        [...params, limit],
      );
      const hits = rows.map(hitOf);
      return descending ? hits.reverse() : hits;
    },

    async readTexts(seqs) {
      if (seqs.length === 0) return [];
      const rows = await store.all(
        `SELECT seq, local_day, display_json FROM coach_timeline_entry WHERE seq IN (${seqs.map(() => "?").join(", ")}) ORDER BY seq`,
        seqs,
      );
      return rows.map((row) => {
        const { local_day: localDay, display_json: displayJson } = row;
        if (typeof localDay !== "string" || typeof displayJson !== "string") {
          throw new CoachTimelineInvariantError("column_display_json");
        }
        return { seq: count(row, "seq"), localDay, displayJson };
      });
    },

    async readDays(fromDay, beforeDay) {
      const rows = await store.all(
        "SELECT DISTINCT local_day FROM coach_timeline_entry WHERE chat_id = ? AND kind <> 'legacy-boundary' AND local_day >= ? AND local_day < ? ORDER BY local_day",
        [COACH_TIMELINE_CHAT_ID, fromDay, beforeDay],
      );
      return rows.flatMap((row) => (typeof row.local_day === "string" ? [row.local_day] : []));
    },

    async readFirstDay() {
      const row = await store.get(
        "SELECT MIN(local_day) AS local_day FROM coach_timeline_entry WHERE chat_id = ? AND kind <> 'legacy-boundary'",
        [COACH_TIMELINE_CHAT_ID],
      );
      return typeof row?.local_day === "string" ? row.local_day : undefined;
    },
  };
}
