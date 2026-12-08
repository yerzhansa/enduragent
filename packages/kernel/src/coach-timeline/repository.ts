import type { Row, SqlValue } from "../store/ports.js";
import {
  COACH_TIMELINE_CHAT_ID,
  COACH_TIMELINE_ENTRY_KINDS,
  type CoachContextEpisode,
  type CoachContextEpisodeCommit,
  type CoachContextEpisodeDraft,
  type CoachContextEpisodeKind,
  type CoachContextState,
  type CoachTimelineEntry,
  type CoachTimelineEntryDraft,
  type CoachTimelineEntryKind,
  type CoachTimelineErasure,
  type CoachTimelineErasureResult,
  type CoachTimelineErasureScope,
  type CoachTimelineMigrationRecord,
  type CoachTimelineMigrationStatus,
  type CoachTimelineRepository,
  type CoachTimelineStore,
} from "./types.js";

const ENTRY_COLUMNS =
  "seq, id, kind, occurred_at_ms, local_day, display_json, model_json, model_tokens, source";
const EPISODE_COLUMNS =
  "id, first_seq, last_seq, first_day, last_day, kind, text, text_tokens, tokens_before, model, prompt_version, created_at_ms";
const INSERT_BATCH = 64;
const KINDS = new Set<string>(COACH_TIMELINE_ENTRY_KINDS);
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/u;

export class CoachTimelineInvariantError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`coach timeline invariant failed: ${code}`);
    this.name = "CoachTimelineInvariantError";
    this.code = code;
  }
}

function text(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== "string") throw new CoachTimelineInvariantError(`column_${column}`);
  return value;
}

function nullableText(row: Row, column: string): string | null {
  const value = row[column];
  if (value === null) return null;
  return text(row, column);
}

function integer(row: Row, column: string): number {
  const value = row[column];
  const number = typeof value === "bigint" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isSafeInteger(number)) {
    throw new CoachTimelineInvariantError(`column_${column}`);
  }
  return number;
}

function entryOf(row: Row): CoachTimelineEntry {
  const kind = text(row, "kind");
  if (!KINDS.has(kind)) throw new CoachTimelineInvariantError("column_kind");
  const source = text(row, "source");
  if (source !== "live" && source !== "migrated") {
    throw new CoachTimelineInvariantError("column_source");
  }
  return {
    seq: integer(row, "seq"),
    id: text(row, "id"),
    kind: kind as CoachTimelineEntryKind,
    occurredAtMs: integer(row, "occurred_at_ms"),
    localDay: text(row, "local_day"),
    displayJson: text(row, "display_json"),
    modelJson: nullableText(row, "model_json"),
    modelTokens: integer(row, "model_tokens"),
    source,
  };
}

function episodeOf(row: Row): CoachContextEpisode {
  return {
    id: integer(row, "id"),
    firstSeq: integer(row, "first_seq"),
    lastSeq: integer(row, "last_seq"),
    firstDay: text(row, "first_day"),
    lastDay: text(row, "last_day"),
    kind: text(row, "kind") as CoachContextEpisodeKind,
    text: text(row, "text"),
    textTokens: integer(row, "text_tokens"),
    tokensBefore: integer(row, "tokens_before"),
    model: nullableText(row, "model"),
    promptVersion: integer(row, "prompt_version"),
    createdAtMs: integer(row, "created_at_ms"),
  };
}

function migrationOf(row: Row): CoachTimelineMigrationRecord {
  return {
    status: text(row, "status") as CoachTimelineMigrationStatus,
    sourceSha256: nullableText(row, "source_sha256"),
    sourceBytes: integer(row, "source_bytes"),
    turnsInSource: integer(row, "turns_in_source"),
    entriesWritten: integer(row, "entries_written"),
    failureCode: nullableText(row, "failure_code"),
    attemptedAtMs: integer(row, "attempted_at_ms"),
  };
}

const ERASURE_SCOPES = new Set<string>(["older-than-90-days", "older-than-1-year", "everything"]);

function erasureOf(row: Row): CoachTimelineErasure {
  const scope = text(row, "scope");
  if (!ERASURE_SCOPES.has(scope)) throw new CoachTimelineInvariantError("column_scope");
  return {
    id: integer(row, "id"),
    beforeMs: integer(row, "before_ms"),
    throughSeq: integer(row, "through_seq"),
    scope: scope as CoachTimelineErasureScope,
    erasedAtMs: integer(row, "erased_at_ms"),
  };
}

function validateDraft(draft: CoachTimelineEntryDraft): void {
  if (draft.id.length === 0) throw new CoachTimelineInvariantError("entry_id");
  if (!KINDS.has(draft.kind)) throw new CoachTimelineInvariantError("entry_kind");
  if (!Number.isSafeInteger(draft.occurredAtMs)) {
    throw new CoachTimelineInvariantError("entry_occurred_at");
  }
  if (!LOCAL_DAY.test(draft.localDay)) throw new CoachTimelineInvariantError("entry_local_day");
  if (!Number.isSafeInteger(draft.modelTokens) || draft.modelTokens < 0) {
    throw new CoachTimelineInvariantError("entry_model_tokens");
  }
  if (draft.modelJson === null && draft.modelTokens !== 0) {
    throw new CoachTimelineInvariantError("entry_model_tokens");
  }
}

function entryParams(draft: CoachTimelineEntryDraft): SqlValue[] {
  return [
    draft.id,
    COACH_TIMELINE_CHAT_ID,
    draft.kind,
    draft.occurredAtMs,
    draft.localDay,
    draft.displayJson,
    draft.modelJson,
    draft.modelTokens,
    draft.source,
  ];
}

const HAS_TEXT = (field: string): string =>
  `(trim(COALESCE(json_extract(display_json, '$.${field}'), '')) <> '')`;

const HISTORY_SUMMARY_SQL = `SELECT COALESCE(SUM(CASE
  WHEN kind IN ('turn', 'turn-interrupted') THEN
    (${HAS_TEXT("athleteText")} OR COALESCE(json_array_length(display_json, '$.attachments'), 0) > 0)
    + ${HAS_TEXT("coachText")}
  WHEN kind = 'decision-requested' THEN ${HAS_TEXT("athleteText")}
  WHEN kind = 'decision-continuation-completed' THEN ${HAS_TEXT("coachText")}
  ELSE 0 END), 0) AS messages,
  (SELECT local_day FROM coach_timeline_entry WHERE chat_id = ? AND kind <> 'legacy-boundary'
    ORDER BY occurred_at_ms, seq LIMIT 1) AS first_local_day
  FROM coach_timeline_entry WHERE chat_id = ? AND kind <> 'legacy-boundary'`;

export function createCoachTimelineRepository(store: CoachTimelineStore): CoachTimelineRepository {
  const readEntries = async (where: string, params: readonly SqlValue[]) =>
    (await store.all(`SELECT ${ENTRY_COLUMNS} FROM coach_timeline_entry ${where}`, params)).map(
      entryOf,
    );

  const nextSeq = async (): Promise<number> => {
    const row = await store.get(
      "SELECT seq FROM sqlite_sequence WHERE name='coach_timeline_entry'",
    );
    return (row === undefined ? 0 : integer(row, "seq")) + 1;
  };

  const readContextState = async (): Promise<CoachContextState | undefined> => {
    const row = await store.get(
      "SELECT origin_seq, flushed_through_seq, updated_at_ms FROM coach_context_state WHERE chat_id = ?",
      [COACH_TIMELINE_CHAT_ID],
    );
    return row === undefined
      ? undefined
      : {
          originSeq: integer(row, "origin_seq"),
          flushedThroughSeq: integer(row, "flushed_through_seq"),
          updatedAtMs: integer(row, "updated_at_ms"),
        };
  };

  const writeContextState = async (state: CoachContextState): Promise<void> => {
    if (
      !Number.isSafeInteger(state.originSeq) ||
      state.originSeq < 1 ||
      !Number.isSafeInteger(state.flushedThroughSeq) ||
      state.flushedThroughSeq < 0 ||
      !Number.isSafeInteger(state.updatedAtMs)
    ) {
      throw new CoachTimelineInvariantError("context_state");
    }
    await store.run(
      "INSERT INTO coach_context_state (chat_id, origin_seq, flushed_through_seq, updated_at_ms) VALUES (?, ?, ?, ?) ON CONFLICT (chat_id) DO UPDATE SET origin_seq = excluded.origin_seq, flushed_through_seq = excluded.flushed_through_seq, updated_at_ms = excluded.updated_at_ms",
      [COACH_TIMELINE_CHAT_ID, state.originSeq, state.flushedThroughSeq, state.updatedAtMs],
    );
  };

  const dropEpisodesAfterGap = async (originSeq: number): Promise<number> => {
    const oldest = await store.get(
      "SELECT MIN(first_seq) AS seq FROM coach_context_episode WHERE chat_id = ?",
      [COACH_TIMELINE_CHAT_ID],
    );
    if (oldest === undefined || oldest.seq === null) return 0;
    const gap = await store.get(
      "SELECT COUNT(*) AS count FROM coach_timeline_entry WHERE seq >= ? AND seq < ? AND model_json IS NOT NULL",
      [originSeq, integer(oldest, "seq")],
    );
    if (gap === undefined || integer(gap, "count") === 0) return 0;
    const episodes = await store.get(
      "SELECT COUNT(*) AS count FROM coach_context_episode WHERE chat_id = ?",
      [COACH_TIMELINE_CHAT_ID],
    );
    await store.run("DELETE FROM coach_context_episode WHERE chat_id = ?", [
      COACH_TIMELINE_CHAT_ID,
    ]);
    return episodes === undefined ? 0 : integer(episodes, "count");
  };

  const insertEpisode = async (draft: CoachContextEpisodeDraft): Promise<void> => {
    await store.run(
      `INSERT INTO coach_context_episode (chat_id, first_seq, last_seq, first_day, last_day, kind, text, text_tokens, tokens_before, model, prompt_version, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        COACH_TIMELINE_CHAT_ID,
        draft.firstSeq,
        draft.lastSeq,
        draft.firstDay,
        draft.lastDay,
        draft.kind,
        draft.text,
        draft.textTokens,
        draft.tokensBefore,
        draft.model,
        draft.promptVersion,
        draft.createdAtMs,
      ],
    );
  };

  return {
    transaction: (work) => store.transaction(work),

    async insertEntries(drafts) {
      const seqs: number[] = [];
      for (let start = 0; start < drafts.length; start += INSERT_BATCH) {
        const batch = drafts.slice(start, start + INSERT_BATCH);
        for (const draft of batch) validateDraft(draft);
        const rows = await store.all(
          `INSERT INTO coach_timeline_entry (id, chat_id, kind, occurred_at_ms, local_day, display_json, model_json, model_tokens, source) VALUES ${batch
            .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .join(", ")} RETURNING seq`,
          batch.flatMap(entryParams),
        );
        if (rows.length !== batch.length) throw new CoachTimelineInvariantError("insert_count");
        seqs.push(...rows.map((row) => integer(row, "seq")).sort((left, right) => left - right));
      }
      return seqs;
    },

    async readEntry(id) {
      return (await readEntries("WHERE id = ?", [id]))[0];
    },

    async readEntriesById(ids) {
      const entries: CoachTimelineEntry[] = [];
      for (let start = 0; start < ids.length; start += INSERT_BATCH) {
        const batch = ids.slice(start, start + INSERT_BATCH);
        entries.push(
          ...(await readEntries(
            `WHERE id IN (${batch.map(() => "?").join(", ")}) ORDER BY seq`,
            batch,
          )),
        );
      }
      return entries.sort((left, right) => left.seq - right.seq);
    },

    async readPosition(seq) {
      const row = await store.get(
        "SELECT seq, occurred_at_ms FROM coach_timeline_entry WHERE seq = ?",
        [seq],
      );
      return row === undefined
        ? undefined
        : { seq: integer(row, "seq"), occurredAtMs: integer(row, "occurred_at_ms") };
    },

    async readNewestModelEntryOfKind(kind, fromSeq) {
      return (
        await readEntries(
          "WHERE kind = ? AND seq >= ? AND model_json IS NOT NULL ORDER BY seq DESC LIMIT 1",
          [kind, fromSeq],
        )
      )[0];
    },

    async readNewestWithIdPrefix(kind, idPrefix) {
      if (!/^[\x21-\x7e]{1,96}$/u.test(idPrefix))
        throw new CoachTimelineInvariantError("id_prefix");
      const end = `${idPrefix.slice(0, -1)}${String.fromCharCode(idPrefix.charCodeAt(idPrefix.length - 1) + 1)}`;
      return (
        await readEntries("WHERE kind = ? AND id >= ? AND id < ? ORDER BY seq DESC LIMIT 1", [
          kind,
          idPrefix,
          end,
        ])
      )[0];
    },

    async readModelEntries(afterSeq) {
      return readEntries("WHERE seq > ? AND model_json IS NOT NULL ORDER BY seq", [afterSeq]);
    },

    async readEntriesFrom(fromSeq, kinds) {
      if (kinds.length === 0) return [];
      return readEntries(
        `WHERE seq >= ? AND kind IN (${kinds.map(() => "?").join(", ")}) ORDER BY seq`,
        [fromSeq, ...kinds],
      );
    },

    async readTerminalTurnIds() {
      const rows = await store.all(
        "SELECT json_extract(display_json, '$.turnId') AS turn_id FROM coach_timeline_entry WHERE kind IN ('turn', 'decision-requested')",
      );
      return rows.flatMap((row) => (typeof row.turn_id === "string" ? [row.turn_id] : []));
    },

    async countVisibleEntries() {
      const row = await store.get(
        "SELECT COUNT(*) AS count FROM coach_timeline_entry WHERE chat_id = ? AND kind <> 'legacy-boundary'",
        [COACH_TIMELINE_CHAT_ID],
      );
      return row === undefined ? 0 : integer(row, "count");
    },

    async readHistorySummary() {
      const row = await store.get(HISTORY_SUMMARY_SQL, [
        COACH_TIMELINE_CHAT_ID,
        COACH_TIMELINE_CHAT_ID,
      ]);
      const firstLocalDay = row?.first_local_day;
      return {
        messages: row === undefined ? 0 : integer(row, "messages"),
        firstLocalDay: typeof firstLocalDay === "string" ? firstLocalDay : null,
      };
    },

    async countEntriesOfKinds(kinds, source) {
      if (kinds.length === 0) return 0;
      const row = await store.get(
        `SELECT COUNT(*) AS count FROM coach_timeline_entry WHERE source = ? AND kind IN (${kinds
          .map(() => "?")
          .join(", ")})`,
        [source, ...kinds],
      );
      return row === undefined ? 0 : integer(row, "count");
    },

    async readVisibleBefore(position, limit) {
      const rows =
        position === null
          ? await readEntries(
              "WHERE chat_id = ? AND kind <> 'legacy-boundary' ORDER BY occurred_at_ms DESC, seq DESC LIMIT ?",
              [COACH_TIMELINE_CHAT_ID, limit],
            )
          : await readEntries(
              "WHERE chat_id = ? AND kind <> 'legacy-boundary' AND (occurred_at_ms, seq) < (?, ?) ORDER BY occurred_at_ms DESC, seq DESC LIMIT ?",
              [COACH_TIMELINE_CHAT_ID, position.occurredAtMs, position.seq, limit],
            );
      return rows.reverse();
    },

    async readVisibleAfter(position, limit, inclusive = false) {
      return readEntries(
        `WHERE chat_id = ? AND kind <> 'legacy-boundary' AND (occurred_at_ms, seq) ${inclusive ? ">=" : ">"} (?, ?) ORDER BY occurred_at_ms, seq LIMIT ?`,
        [COACH_TIMELINE_CHAT_ID, position.occurredAtMs, position.seq, limit],
      );
    },

    async readFirstVisibleOnOrAfterDay(localDay) {
      const row = await store.get(
        "SELECT seq, occurred_at_ms FROM coach_timeline_entry WHERE chat_id = ? AND kind <> 'legacy-boundary' AND local_day = (SELECT MIN(local_day) FROM coach_timeline_entry WHERE chat_id = ? AND kind <> 'legacy-boundary' AND local_day >= ?) ORDER BY occurred_at_ms, seq LIMIT 1",
        [COACH_TIMELINE_CHAT_ID, COACH_TIMELINE_CHAT_ID, localDay],
      );
      return row === undefined
        ? undefined
        : { seq: integer(row, "seq"), occurredAtMs: integer(row, "occurred_at_ms") };
    },

    async readErasedEntries(erasure) {
      return readEntries("WHERE seq <= ? AND occurred_at_ms < ? ORDER BY seq", [
        erasure.throughSeq,
        erasure.beforeMs,
      ]);
    },

    readContextState,
    writeContextState,

    async readNewestEpisode() {
      const row = await store.get(
        `SELECT ${EPISODE_COLUMNS} FROM coach_context_episode WHERE chat_id = ? ORDER BY last_seq DESC LIMIT 1`,
        [COACH_TIMELINE_CHAT_ID],
      );
      return row === undefined ? undefined : episodeOf(row);
    },

    async readNewestEpisodes(limit) {
      return (
        await store.all(
          `SELECT ${EPISODE_COLUMNS} FROM coach_context_episode WHERE chat_id = ? ORDER BY last_seq DESC LIMIT ?`,
          [COACH_TIMELINE_CHAT_ID, limit],
        )
      ).map(episodeOf);
    },

    insertEpisode,

    async readEntriesInRange(fromSeq, throughSeq) {
      return readEntries("WHERE seq >= ? AND seq <= ? ORDER BY seq", [fromSeq, throughSeq]);
    },

    async readLegacyFlushedThroughSeq() {
      const row = await store.get(
        "SELECT MAX(seq) AS seq FROM coach_timeline_entry WHERE kind = 'legacy-boundary' AND source = 'migrated' AND seq > (SELECT MIN(seq) FROM coach_timeline_entry WHERE source = 'live')",
      );
      return row === undefined || row.seq === null ? 0 : integer(row, "seq");
    },

    async advanceFlushWatermark(throughSeq, atMs) {
      if (!Number.isSafeInteger(throughSeq) || throughSeq < 0 || !Number.isSafeInteger(atMs)) {
        throw new CoachTimelineInvariantError("context_state");
      }
      await store.run(
        "UPDATE coach_context_state SET flushed_through_seq = ?, updated_at_ms = ? WHERE chat_id = ? AND flushed_through_seq < ?",
        [throughSeq, atMs, COACH_TIMELINE_CHAT_ID, throughSeq],
      );
    },

    async commitEpisode(draft, expectedModelEntries): Promise<CoachContextEpisodeCommit> {
      return store.transaction(async () => {
        const state = await readContextState();
        if (state === undefined) return "stale";
        const newest = await store.get(
          "SELECT MAX(last_seq) AS seq FROM coach_context_episode WHERE chat_id = ?",
          [COACH_TIMELINE_CHAT_ID],
        );
        const expectedFirstSeq =
          newest === undefined || newest.seq === null
            ? state.originSeq
            : integer(newest, "seq") + 1;
        if (draft.firstSeq !== expectedFirstSeq) return "stale";
        const counted = await store.get(
          "SELECT COUNT(*) AS count FROM coach_timeline_entry WHERE seq >= ? AND seq <= ? AND model_json IS NOT NULL",
          [draft.firstSeq, draft.lastSeq],
        );
        if ((counted === undefined ? 0 : integer(counted, "count")) !== expectedModelEntries) {
          return "stale";
        }
        await insertEpisode(draft);
        return "committed";
      });
    },

    async recordMigration(record) {
      await store.run(
        "INSERT INTO coach_timeline_migration (status, source_sha256, source_bytes, turns_in_source, entries_written, failure_code, attempted_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
          record.status,
          record.sourceSha256,
          record.sourceBytes,
          record.turnsInSource,
          record.entriesWritten,
          record.failureCode,
          record.attemptedAtMs,
        ],
      );
    },

    async readMigrations() {
      return (
        await store.all(
          "SELECT status, source_sha256, source_bytes, turns_in_source, entries_written, failure_code, attempted_at_ms FROM coach_timeline_migration ORDER BY id",
        )
      ).map(migrationOf);
    },

    async recordErasure(draft) {
      const newest = await store.get(
        "SELECT COALESCE(MAX(seq), 0) AS seq FROM coach_timeline_entry",
      );
      const throughSeq = newest === undefined ? 0 : integer(newest, "seq");
      const row = await store.get(
        "INSERT INTO coach_timeline_erasure (before_ms, through_seq, scope, erased_at_ms) VALUES (?, ?, ?, ?) RETURNING id",
        [draft.beforeMs, throughSeq, draft.scope, draft.erasedAtMs],
      );
      if (row === undefined) throw new CoachTimelineInvariantError("erasure_insert");
      return { ...draft, id: integer(row, "id"), throughSeq };
    },

    async readPendingErasure() {
      const row = await store.get(
        "SELECT id, before_ms, through_seq, scope, erased_at_ms FROM coach_timeline_erasure AS erasure WHERE EXISTS (SELECT 1 FROM coach_timeline_entry AS entry WHERE entry.seq <= erasure.through_seq AND entry.occurred_at_ms < erasure.before_ms) ORDER BY id DESC LIMIT 1",
      );
      return row === undefined ? undefined : erasureOf(row);
    },

    async readLatestErasure() {
      const row = await store.get(
        "SELECT id, before_ms, through_seq, scope, erased_at_ms FROM coach_timeline_erasure ORDER BY id DESC LIMIT 1",
      );
      return row === undefined ? undefined : erasureOf(row);
    },

    async readErasedBeforeMs() {
      const row = await store.get(
        "SELECT MAX(MIN(before_ms, erased_at_ms + 1)) AS before_ms FROM coach_timeline_erasure",
      );
      return row === undefined || row.before_ms === null ? undefined : integer(row, "before_ms");
    },

    async erase(erasure: CoachTimelineErasure): Promise<CoachTimelineErasureResult> {
      const range = "entry.seq <= ? AND entry.occurred_at_ms < ?";
      const bounds = [erasure.throughSeq, erasure.beforeMs];
      const counted = await store.get(
        `SELECT COUNT(*) AS count FROM coach_timeline_entry AS entry WHERE ${range}`,
        bounds,
      );
      const deletedEntries = counted === undefined ? 0 : integer(counted, "count");
      const overlapping = `EXISTS (SELECT 1 FROM coach_timeline_entry AS entry WHERE ${range} AND entry.seq BETWEEN coach_context_episode.first_seq AND coach_context_episode.last_seq)`;
      const episodes = await store.get(
        `SELECT COUNT(*) AS count FROM coach_context_episode WHERE ${overlapping}`,
        bounds,
      );
      const deletedEpisodes = episodes === undefined ? 0 : integer(episodes, "count");
      await store.run(`DELETE FROM coach_context_episode WHERE ${overlapping}`, bounds);
      await store.run(`DELETE FROM coach_timeline_entry AS entry WHERE ${range}`, bounds);
      const current = await readContextState();
      if (current === undefined) return { deletedEntries, deletedEpisodes, state: undefined };
      const firstModel = await store.get(
        "SELECT MIN(seq) AS seq FROM coach_timeline_entry WHERE seq >= ? AND model_json IS NOT NULL",
        [current.originSeq],
      );
      const firstModelSeq =
        firstModel === undefined || firstModel.seq === null
          ? undefined
          : integer(firstModel, "seq");
      const originSeq = firstModelSeq ?? Math.max(current.originSeq, await nextSeq());
      const firstUnflushed = await store.get(
        "SELECT MIN(seq) AS seq FROM coach_timeline_entry WHERE seq > ? AND seq < ? AND (model_json IS NOT NULL OR kind IN ('turn', 'turn-interrupted'))",
        [current.flushedThroughSeq, originSeq],
      );
      const flushableThroughSeq =
        firstUnflushed === undefined || firstUnflushed.seq === null
          ? originSeq - 1
          : integer(firstUnflushed, "seq") - 1;
      const state: CoachContextState = {
        originSeq,
        flushedThroughSeq: Math.max(current.flushedThroughSeq, flushableThroughSeq),
        updatedAtMs: erasure.erasedAtMs,
      };
      await writeContextState(state);
      const unchained = await dropEpisodesAfterGap(originSeq);
      return { deletedEntries, deletedEpisodes: deletedEpisodes + unchained, state };
    },
  };
}
