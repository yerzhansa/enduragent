import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type {
  CoachTimelineEntryDraft,
  CoachTimelineMigrationRecord,
  CoachTimelineRepository,
  SqlStore,
} from "@enduragent/kernel/store";
import { canonicalJson } from "./canonical-json.js";
import {
  buildImportPlan,
  estimateTextTokens,
  parseSessionText,
  parseTranscript,
  TimelineImportError,
  type ImportPlan,
} from "./import-plan.js";
import {
  deleteLegacyDesktopFiles,
  LEGACY_RETENTION_MS,
  listLegacyDesktopFiles,
} from "./legacy-files.js";
import { pageTurnOf, TIMELINE_CHAT_ID } from "./records.js";
import type { TranscriptTurnRecord } from "@enduragent/core";

export type CoachTimelineMigrationState =
  | { readonly status: "pending" }
  | { readonly status: "done" | "empty" }
  | { readonly status: "failed"; readonly failureCode: string };

export interface CoachTimelineImportInput {
  readonly root: string;
  readonly platform: NodeJS.Platform;
  readonly repository: CoachTimelineRepository;
  readonly store: SqlStore;
  readonly timezone: string;
  readonly now: () => number;
  readonly tamper?: (drafts: CoachTimelineEntryDraft[]) => CoachTimelineEntryDraft[];
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new TimelineImportError("plan_index");
  return value;
}

function turnHash(record: TranscriptTurnRecord): string {
  return sha256(canonicalJson(pageTurnOf(record)));
}

export function migrationStateOf(
  records: readonly CoachTimelineMigrationRecord[],
): CoachTimelineMigrationState {
  if (records.some((record) => record.status === "done")) return { status: "done" };
  if (records.some((record) => record.status === "empty")) return { status: "empty" };
  const latest = records.at(-1);
  return latest === undefined
    ? { status: "pending" }
    : { status: "failed", failureCode: latest.failureCode ?? "unknown" };
}

async function verify(
  input: CoachTimelineImportInput,
  plan: ImportPlan,
  sourceTurnIds: ReadonlySet<string>,
): Promise<void> {
  const repository = input.repository;
  const attachmentRows = await input.store.all(
    "SELECT DISTINCT message_id FROM chat_message_attachment WHERE conversation_id = ?",
    [TIMELINE_CHAT_ID],
  );
  const resolvedBefore = attachmentRows
    .map((row) => String(row.message_id))
    .filter((messageId) => sourceTurnIds.has(messageId));
  const resolvedAfter = await repository.readEntriesById(resolvedBefore);
  if (resolvedAfter.length !== resolvedBefore.length) {
    throw new TimelineImportError("attachment_orphaned");
  }
  const boundaryRows = await input.store.all(
    "SELECT DISTINCT source_boundary_ref FROM plan_source_request WHERE source_chat_id = ? AND source_boundary_ref IS NOT NULL",
    [TIMELINE_CHAT_ID],
  );
  for (const row of boundaryRows) {
    const ref = String(row.source_boundary_ref);
    if (!plan.boundaryIds.has(ref)) continue;
    const entry = await repository.readEntry(ref);
    if (entry?.kind !== "legacy-boundary") throw new TimelineImportError("boundary_unresolved");
  }
  const entries = await repository.readEntriesById(plan.turnRecords.map((record) => record.turnId));
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const record of plan.turnRecords) {
    const entry = byId.get(record.turnId);
    if (entry === undefined) throw new TimelineImportError("turn_missing");
    if (turnHash(JSON.parse(entry.displayJson) as TranscriptTurnRecord) !== turnHash(record)) {
      throw new TimelineImportError("turn_hash_mismatch");
    }
  }
  const written = await repository.countEntriesOfKinds(["turn", "turn-interrupted"], "migrated");
  if (written !== plan.turnRecords.length) throw new TimelineImportError("turn_count_mismatch");
}

async function writePlan(input: CoachTimelineImportInput, plan: ImportPlan, modelScope: boolean) {
  const repository = input.repository;
  const drafts = input.tamper?.(plan.drafts) ?? plan.drafts;
  const seqs = await repository.insertEntries(drafts);
  if (!modelScope || seqs.length === 0) return;
  const seqAt = (index: number): number =>
    index < 0
      ? required(seqs[0]) - 1
      : required(seqs[Math.min(index, seqs.length - 1)]) + Math.max(0, index - seqs.length + 1);
  const originSeq = seqAt(plan.originIndex);
  await repository.writeContextState({
    originSeq,
    flushedThroughSeq: Math.min(seqAt(plan.flushedThroughIndex), originSeq - 1),
    updatedAtMs: input.now(),
  });
  const carried = plan.carried;
  if (carried === null) return;
  const covered = drafts.slice(carried.firstIndex, carried.lastIndex + 1);
  await repository.insertEpisode({
    firstSeq: seqAt(carried.firstIndex),
    lastSeq: seqAt(carried.lastIndex),
    firstDay: required(covered[0]).localDay,
    lastDay: required(covered.at(-1)).localDay,
    kind: "carried",
    text: carried.text,
    textTokens: estimateTextTokens(carried.text),
    tokensBefore: covered.reduce((total, draft) => total + draft.modelTokens, 0),
    model: null,
    promptVersion: 1,
    createdAtMs: input.now(),
  });
}

export async function importCoachTimeline(
  input: CoachTimelineImportInput,
): Promise<CoachTimelineMigrationState> {
  const repository = input.repository;
  const prior = migrationStateOf(await repository.readMigrations());
  if (prior.status === "done" || prior.status === "empty") return prior;
  const files = listLegacyDesktopFiles(input.root, input.platform);
  const attemptedAtMs = input.now();
  if (files.transcript === null) {
    await repository.recordMigration({
      status: "empty",
      sourceSha256: null,
      sourceBytes: 0,
      turnsInSource: 0,
      entriesWritten: 0,
      failureCode: null,
      attemptedAtMs,
    });
    return { status: "empty" };
  }
  const bytes = readFileSync(files.transcript);
  const sourceSha256 = sha256(bytes);
  const transcript = parseTranscript(bytes.toString("utf8"));
  const turnsInSource =
    transcript.records.filter(
      (record) => record.kind === "turn-completed" || record.kind === "turn-interrupted",
    ).length + transcript.quarantined;
  const base = { sourceSha256, sourceBytes: bytes.length, turnsInSource, attemptedAtMs };
  try {
    await repository.transaction(async () => {
      const modelScope = (await repository.readContextState()) === undefined;
      const plan = buildImportPlan({
        transcript,
        session: modelScope
          ? parseSessionText(files.session === null ? null : readFileSync(files.session, "utf8"))
          : [],
        flushPendingResetIds: files.flushPendingResetIds,
        timezone: input.timezone,
        modelScope,
      });
      await writePlan(input, plan, modelScope);
      await verify(input, plan, new Set(plan.turnRecords.map((record) => record.turnId)));
      await repository.recordMigration({
        ...base,
        status: "done",
        entriesWritten: plan.drafts.length,
        failureCode: null,
      });
    });
    return { status: "done" };
  } catch (error) {
    const failureCode = error instanceof TimelineImportError ? error.code : "write_failed";
    await repository.recordMigration({
      ...base,
      status: "failed",
      entriesWritten: 0,
      failureCode,
    });
    return { status: "failed", failureCode };
  }
}

export async function removeExpiredLegacyFiles(input: {
  readonly root: string;
  readonly platform: NodeJS.Platform;
  readonly repository: CoachTimelineRepository;
  readonly now: () => number;
}): Promise<number> {
  const done = (await input.repository.readMigrations()).find((record) => record.status === "done");
  if (done === undefined || input.now() - done.attemptedAtMs < LEGACY_RETENTION_MS) return 0;
  return deleteLegacyDesktopFiles(input.root, input.platform);
}
