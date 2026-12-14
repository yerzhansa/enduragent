import type { Row, SqlReadStore, SqlValue } from "../store/ports.js";
import { CoachTimelineInvariantError } from "./repository.js";
import { COACH_TIMELINE_CHAT_ID, type CoachTimelinePosition } from "./types.js";

export type CoachTimelineSearchEngine = "fts" | "like";

export interface CoachTimelineSearchQuery {
  readonly terms: readonly string[];
  readonly engine: CoachTimelineSearchEngine;
  readonly fromDay?: string;
  readonly toDay?: string;
}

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
  readHits(query: CoachTimelineSearchQuery, limit: number): Promise<CoachTimelineSearchHit[]>;
  readTexts(seqs: readonly number[]): Promise<CoachTimelineSearchText[]>;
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
    params.push(terms.map((term) => `"${term}"*`).join(" AND "));
  } else {
    from =
      "coach_timeline_search_text AS search JOIN coach_timeline_entry AS entry ON entry.seq = search.seq";
    const patterns = terms.map((term) => `%${term}%`);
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

    async readHits(query, limit) {
      const { from, where, params } = matching(query);
      const rows = await store.all(
        `SELECT entry.seq AS seq, entry.occurred_at_ms AS occurred_at_ms, entry.local_day AS local_day FROM ${from} WHERE ${where.join(" AND ")} ORDER BY entry.occurred_at_ms DESC, entry.seq DESC LIMIT ?`,
        [...params, limit],
      );
      return rows.map(hitOf).reverse();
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
  };
}
