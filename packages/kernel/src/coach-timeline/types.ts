import type { MigratorStore } from "../store/migrator.js";
import type { SqlStore } from "../store/ports.js";

export type CoachTimelineStore = SqlStore & Pick<MigratorStore, "transaction">;

export const COACH_TIMELINE_CHAT_ID = "desktop";

export const COACH_TIMELINE_ENTRY_KINDS = [
  "turn",
  "turn-interrupted",
  "decision-requested",
  "decision-answered",
  "decision-skipped",
  "decision-abandoned",
  "decision-continuation-completed",
  "card",
  "card-resolved",
  "legacy-boundary",
] as const;
export type CoachTimelineEntryKind = (typeof COACH_TIMELINE_ENTRY_KINDS)[number];

export type CoachTimelineEntrySource = "live" | "migrated";

export interface CoachTimelineEntryDraft {
  readonly id: string;
  readonly kind: CoachTimelineEntryKind;
  readonly occurredAtMs: number;
  readonly localDay: string;
  readonly displayJson: string;
  readonly modelJson: string | null;
  readonly modelTokens: number;
  readonly source: CoachTimelineEntrySource;
}

export interface CoachTimelineEntry extends CoachTimelineEntryDraft {
  readonly seq: number;
}

export interface CoachTimelineHistorySummary {
  readonly messages: number;
  readonly firstLocalDay: string | null;
}
export interface CoachTimelinePosition {
  readonly seq: number;
  readonly occurredAtMs: number;
}

export interface CoachContextState {
  readonly originSeq: number;
  readonly flushedThroughSeq: number;
  readonly updatedAtMs: number;
}

export type CoachContextEpisodeKind = "summary" | "digest" | "carried";

export interface CoachContextEpisodeDraft {
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly firstDay: string;
  readonly lastDay: string;
  readonly kind: CoachContextEpisodeKind;
  readonly text: string;
  readonly textTokens: number;
  readonly tokensBefore: number;
  readonly model: string | null;
  readonly promptVersion: number;
  readonly createdAtMs: number;
}

export interface CoachContextEpisode extends CoachContextEpisodeDraft {
  readonly id: number;
}

export type CoachTimelineMigrationStatus = "done" | "failed" | "empty";

export interface CoachTimelineMigrationRecord {
  readonly status: CoachTimelineMigrationStatus;
  readonly sourceSha256: string | null;
  readonly sourceBytes: number;
  readonly turnsInSource: number;
  readonly entriesWritten: number;
  readonly failureCode: string | null;
  readonly attemptedAtMs: number;
}

export type CoachTimelineErasureScope = "older-than-90-days" | "older-than-1-year" | "everything";

export interface CoachTimelineErasureDraft {
  readonly beforeMs: number;
  readonly scope: CoachTimelineErasureScope;
  readonly erasedAtMs: number;
}

export interface CoachTimelineErasure extends CoachTimelineErasureDraft {
  readonly id: number;
  readonly throughSeq: number;
}

export type CoachContextEpisodeCommit = "committed" | "stale";

export interface CoachTimelineErasureResult {
  readonly deletedEntries: number;
  readonly deletedEpisodes: number;
  readonly state: CoachContextState | undefined;
}

export interface CoachTimelineRepository {
  transaction<T>(work: () => Promise<T>): Promise<T>;
  insertEntries(drafts: readonly CoachTimelineEntryDraft[]): Promise<number[]>;
  readEntry(id: string): Promise<CoachTimelineEntry | undefined>;
  readEntriesById(ids: readonly string[]): Promise<CoachTimelineEntry[]>;
  readPosition(seq: number): Promise<CoachTimelinePosition | undefined>;
  readNewestModelEntryOfKind(
    kind: CoachTimelineEntryKind,
    fromSeq: number,
  ): Promise<CoachTimelineEntry | undefined>;
  readNewestWithIdPrefix(
    kind: CoachTimelineEntryKind,
    idPrefix: string,
  ): Promise<CoachTimelineEntry | undefined>;
  readModelEntries(afterSeq: number): Promise<CoachTimelineEntry[]>;
  readEntriesFrom(
    fromSeq: number,
    kinds: readonly CoachTimelineEntryKind[],
  ): Promise<CoachTimelineEntry[]>;
  readTerminalTurnIds(): Promise<string[]>;
  countVisibleEntries(): Promise<number>;
  readHistorySummary(): Promise<CoachTimelineHistorySummary>;
  countEntriesOfKinds(
    kinds: readonly CoachTimelineEntryKind[],
    source: CoachTimelineEntrySource,
  ): Promise<number>;
  readVisibleBefore(
    position: CoachTimelinePosition | null,
    limit: number,
  ): Promise<CoachTimelineEntry[]>;
  readVisibleAfter(
    position: CoachTimelinePosition,
    limit: number,
    inclusive?: boolean,
  ): Promise<CoachTimelineEntry[]>;
  readFirstVisibleOnOrAfterDay(localDay: string): Promise<CoachTimelinePosition | undefined>;
  readErasedEntries(erasure: CoachTimelineErasure): Promise<CoachTimelineEntry[]>;
  readContextState(): Promise<CoachContextState | undefined>;
  writeContextState(state: CoachContextState): Promise<void>;
  readNewestEpisode(): Promise<CoachContextEpisode | undefined>;
  readNewestEpisodes(limit: number): Promise<CoachContextEpisode[]>;
  insertEpisode(draft: CoachContextEpisodeDraft): Promise<void>;
  readEntriesInRange(fromSeq: number, throughSeq: number): Promise<CoachTimelineEntry[]>;
  readLegacyFlushedThroughSeq(): Promise<number>;
  advanceFlushWatermark(throughSeq: number, atMs: number): Promise<void>;
  commitEpisode(
    draft: CoachContextEpisodeDraft,
    expectedModelEntries: number,
  ): Promise<CoachContextEpisodeCommit>;
  recordMigration(record: CoachTimelineMigrationRecord): Promise<void>;
  readMigrations(): Promise<CoachTimelineMigrationRecord[]>;
  recordErasure(draft: CoachTimelineErasureDraft): Promise<CoachTimelineErasure>;
  readPendingErasure(): Promise<CoachTimelineErasure | undefined>;
  readLatestErasure(): Promise<CoachTimelineErasure | undefined>;
  readErasedBeforeMs(): Promise<number | undefined>;
  erase(erasure: CoachTimelineErasure): Promise<CoachTimelineErasureResult>;
}
