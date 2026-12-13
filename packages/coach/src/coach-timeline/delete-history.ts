import type {
  ConversationHistoryScope,
  DeleteConversationHistoryRpcResult,
  DeleteHistoryRefusal,
} from "@enduragent/coach-contract";
import { removeCompactionSummaries } from "@enduragent/core";
import { dayStartInTZ, todayInTZ } from "@enduragent/engine/sport";
import type {
  CoachTimelineEntry,
  CoachTimelineErasure,
  CoachTimelineRepository,
  SqlStore,
} from "@enduragent/kernel/store";
import type { PlanningRequestSourceCleanupTarget } from "../planning-request-source-cleanup.js";
import type { CoachTimelineMigrationState } from "./importer.js";
import { deleteLegacyDesktopFiles, listLegacyDesktopFiles } from "./legacy-files.js";
import { decisionEntryId, TIMELINE_CHAT_ID } from "./records.js";

const ID_BATCH = 200;
const DECISION_SETTLING_KINDS = [
  "decision-answered",
  "decision-skipped",
  "decision-abandoned",
  "decision-continuation-completed",
] as const;
const refused = (reason: DeleteHistoryRefusal) =>
  ({ schemaVersion: 2, status: "refused", reason }) as const;
const BUSY = { schemaVersion: 1, status: "busy" } as const;
const MIGRATION_INCOMPLETE = { schemaVersion: 1, status: "migration-incomplete" } as const;

export interface ChatHistoryGuard {
  hold<T>(work: () => Promise<T>): Promise<T>;
  refusal(): DeleteHistoryRefusal | null;
  workoutSending(): Promise<boolean>;
  closePostedBefore(beforeMs: number): Promise<"closed" | "sending">;
}

export interface DeleteHistoryDependencies {
  readonly chat?: ChatHistoryGuard | undefined;
  readonly root: string;
  readonly platform: NodeJS.Platform;
  readonly repository: CoachTimelineRepository;
  readonly store: SqlStore;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly migrationState: () => Promise<CoachTimelineMigrationState>;
  readonly turnRunning: () => boolean;
  readonly queuedMessages: () => Promise<number>;
  readonly removeChatQueueIfEmpty: () => Promise<void>;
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

function decisionIdOf(entry: CoachTimelineEntry): string {
  return (JSON.parse(entry.displayJson) as { readonly decisionId: string }).decisionId;
}

function cardIdOf(entry: CoachTimelineEntry): string {
  return (JSON.parse(entry.displayJson) as { readonly cardId: string }).cardId;
}

async function cutBeforeSplitPairs(
  repository: CoachTimelineRepository,
  cutoffMs: number,
): Promise<number> {
  const settling = await repository.readEntriesFrom(1, DECISION_SETTLING_KINDS);
  const receipts = await repository.readEntriesFrom(1, ["card-resolved"]);
  let cut = cutoffMs;
  for (;;) {
    const kept = (entries: readonly CoachTimelineEntry[]) =>
      entries.filter((entry) => entry.occurredAtMs >= cut);
    const openers = await repository.readEntriesById([
      ...kept(settling).map((entry) => decisionEntryId(decisionIdOf(entry), "requested")),
      ...kept(receipts).map(cardIdOf),
    ]);
    const split = openers.filter((opener) => opener.occurredAtMs < cut);
    if (split.length === 0) return cut;
    cut = Math.min(...split.map((opener) => opener.occurredAtMs));
  }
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
  if (erasure.scope === "everything") await deps.removeChatQueueIfEmpty();
  const result = await deps.repository.transaction(() => deps.repository.erase(erasure));
  await deps.afterErase();
  return result.deletedEntries;
}

async function eraseHistory(
  deps: DeleteHistoryDependencies,
  scope: ConversationHistoryScope,
): Promise<DeleteConversationHistoryRpcResult> {
  await finishUnfinishedErasure(deps);
  const nowMs = deps.now();
  const cutoffMs = erasureCutoffMs(scope, nowMs, deps.timezone());
  const beforeMs = await cutBeforeSplitPairs(deps.repository, cutoffMs);
  if ((await deps.chat?.closePostedBefore(beforeMs)) === "sending") {
    return refused("workout-sending");
  }
  const erasure = await deps.repository.recordErasure({ beforeMs, scope, erasedAtMs: nowMs });
  const deletedEntries = await completeErasure(deps, erasure);
  return { schemaVersion: 1, status: "deleted", deletedEntries };
}

export async function deleteConversationHistory(
  deps: DeleteHistoryDependencies,
  scope: ConversationHistoryScope,
): Promise<DeleteConversationHistoryRpcResult> {
  const migration = await deps.migrationState();
  if (scope !== "everything" && migration.status !== "done" && migration.status !== "empty") {
    return MIGRATION_INCOMPLETE;
  }
  const { chat } = deps;
  if (chat !== undefined) {
    return chat.hold(async () => {
      const reason = chat.refusal();
      return reason === null ? deps.withLock(() => eraseHistory(deps, scope)) : refused(reason);
    });
  }
  if (deps.turnRunning()) return BUSY;
  return deps.withLock(async () =>
    (await deps.queuedMessages()) > 0 ? BUSY : eraseHistory(deps, scope),
  );
}

export async function unfinishedErasure(
  deps: Pick<DeleteHistoryDependencies, "repository" | "root" | "platform">,
): Promise<CoachTimelineErasure | undefined> {
  const pending = await deps.repository.readPendingErasure();
  if (pending !== undefined) return pending;
  if (listLegacyDesktopFiles(deps.root, deps.platform).all.length === 0) return undefined;
  return deps.repository.readLatestErasure();
}

export async function finishUnfinishedErasure(deps: DeleteHistoryDependencies): Promise<void> {
  const erasure = await unfinishedErasure(deps);
  if (erasure !== undefined) await completeErasure(deps, erasure);
}
