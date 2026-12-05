import { rmSync } from "node:fs";
import type {
  ConversationHistoryScope,
  DeleteConversationHistoryRpcResult,
} from "@enduragent/coach-contract";
import { removeCompactionSummaries } from "@enduragent/core";
import { dayStartInTZ, todayInTZ } from "@enduragent/engine/sport";
import type {
  CoachTimelineErasure,
  CoachTimelineRepository,
  SqlStore,
} from "@enduragent/kernel/store";
import type { PlanningRequestSourceCleanupTarget } from "../planning-request-source-cleanup.js";
import type { CoachTimelineMigrationState } from "./importer.js";
import { chatQueuePath, deleteLegacyDesktopFiles } from "./legacy-files.js";
import { TIMELINE_CHAT_ID } from "./records.js";

const ID_BATCH = 200;
const BUSY = { schemaVersion: 1, status: "busy" } as const;
const MIGRATION_INCOMPLETE = { schemaVersion: 1, status: "migration-incomplete" } as const;

export interface DeleteHistoryDependencies {
  readonly root: string;
  readonly platform: NodeJS.Platform;
  readonly repository: CoachTimelineRepository;
  readonly store: SqlStore;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly migrationState: () => Promise<CoachTimelineMigrationState>;
  readonly turnRunning: () => boolean;
  readonly queuedMessages: () => Promise<number>;
  readonly withLock: <T>(work: () => Promise<T>) => Promise<T>;
  readonly cleanupPlanningSources: (target: PlanningRequestSourceCleanupTarget) => Promise<void>;
  readonly cleanupAttachments: (attachmentIds: readonly string[]) => Promise<void>;
  readonly afterErase: () => Promise<void>;
}

function shiftDay(day: string, scope: Exclude<ConversationHistoryScope, "everything">): string {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  if (scope === "older-than-90-days") {
    return new Date(Date.UTC(year, month - 1, date - 90)).toISOString().slice(0, 10);
  }
  const lastDate = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
  return new Date(Date.UTC(year - 1, month - 1, Math.min(date, lastDate)))
    .toISOString()
    .slice(0, 10);
}

export function erasureCutoffMs(
  scope: ConversationHistoryScope,
  nowMs: number,
  timezone: string,
): number {
  if (scope === "everything") return Number.MAX_SAFE_INTEGER;
  return dayStartInTZ(shiftDay(todayInTZ(timezone, new Date(nowMs)), scope), timezone);
}

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += ID_BATCH) {
    out.push(items.slice(start, start + ID_BATCH));
  }
  return out;
}

async function erasedTargets(
  deps: DeleteHistoryDependencies,
  erasure: CoachTimelineErasure,
): Promise<PlanningRequestSourceCleanupTarget> {
  const entries = await deps.repository.readErasedEntries(erasure);
  const messageIds = new Set<string>();
  const attachmentIds = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === "legacy-boundary") continue;
    const record = JSON.parse(entry.displayJson) as {
      readonly turnId?: unknown;
      readonly messageId?: unknown;
      readonly attachments?: readonly { readonly attachmentId: string }[];
    };
    for (const id of [record.turnId, record.messageId]) {
      if (typeof id === "string") messageIds.add(id);
    }
    for (const attachment of record.attachments ?? []) attachmentIds.add(attachment.attachmentId);
  }
  for (const batch of chunks([...messageIds])) {
    const rows = await deps.store.all(
      `SELECT attachment_id FROM chat_message_attachment WHERE conversation_id = ? AND message_id IN (${batch
        .map(() => "?")
        .join(", ")})`,
      [TIMELINE_CHAT_ID, ...batch],
    );
    for (const row of rows) attachmentIds.add(String(row.attachment_id));
  }
  return { messageIds: [...messageIds], attachmentIds: [...attachmentIds] };
}

function includeNoteDate(
  erasure: CoachTimelineErasure,
  timezone: string,
): (date: string) => boolean {
  if (erasure.scope === "everything") {
    const today = todayInTZ(timezone, new Date(erasure.erasedAtMs));
    return (date) => date <= today;
  }
  const cutoffDay = todayInTZ(timezone, new Date(erasure.beforeMs));
  return (date) => date < cutoffDay;
}

export async function completeErasure(
  deps: DeleteHistoryDependencies,
  erasure: CoachTimelineErasure,
): Promise<number> {
  const targets = await erasedTargets(deps, erasure);
  await deps.cleanupPlanningSources(targets);
  for (const batch of chunks(targets.attachmentIds)) await deps.cleanupAttachments(batch);
  removeCompactionSummaries(deps.root, {
    platform: deps.platform,
    includeDate: includeNoteDate(erasure, deps.timezone()),
  });
  deleteLegacyDesktopFiles(deps.root, deps.platform);
  if (erasure.scope === "everything") rmSync(chatQueuePath(deps.root), { force: true });
  const result = await deps.repository.transaction(() => deps.repository.erase(erasure));
  await deps.afterErase();
  return result.deletedEntries;
}

export async function deleteConversationHistory(
  deps: DeleteHistoryDependencies,
  scope: ConversationHistoryScope,
): Promise<DeleteConversationHistoryRpcResult> {
  const migration = await deps.migrationState();
  if (scope !== "everything" && migration.status !== "done" && migration.status !== "empty") {
    return MIGRATION_INCOMPLETE;
  }
  if (deps.turnRunning()) return BUSY;
  return deps.withLock(async () => {
    if ((await deps.queuedMessages()) > 0) return BUSY;
    const nowMs = deps.now();
    const erasure = await deps.repository.recordErasure({
      beforeMs: erasureCutoffMs(scope, nowMs, deps.timezone()),
      scope,
      erasedAtMs: nowMs,
    });
    const deletedEntries = await completeErasure(deps, erasure);
    return { schemaVersion: 1, status: "deleted", deletedEntries };
  });
}

export async function resumePendingErasure(deps: DeleteHistoryDependencies): Promise<boolean> {
  return deps.withLock(async () => {
    const pending = await deps.repository.readPendingErasure();
    if (pending === undefined) return false;
    await completeErasure(deps, pending);
    return true;
  });
}
