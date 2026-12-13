import { rmSync } from "node:fs";
import type {
  AnswerCoachCardRpcResult,
  CoachTimelineOperations,
  ConversationMigrationRpcResult,
} from "@enduragent/coach-contract";
import {
  readUsageLedger,
  type ConversationStorePort,
  type SubsystemLogger,
} from "@enduragent/core";
import {
  ConversationCompactionScheduler,
  isSessionLockHeld,
  withSessionLock,
  type ConversationSearchPort,
} from "@enduragent/engine";
import {
  createCoachTimelineRepository,
  type CoachTimelineRepository,
  type CoachTimelineStore,
} from "@enduragent/kernel/store";
import type { createPlanningRequestSourceCleanup } from "../planning-request-source-cleanup.js";
import { createCoachCards, type CoachCards } from "./cards.js";
import { routeConversationStore } from "./conversation-router.js";
import {
  deleteConversationHistory,
  finishUnfinishedErasure,
  unfinishedErasure,
  type ChatHistoryGuard,
  type DeleteHistoryDependencies,
} from "./delete-history.js";
import {
  importCoachTimeline,
  migrationStateOf,
  removeExpiredLegacyFiles,
  type CoachTimelineMigrationState,
} from "./importer.js";
import { chatQueuePath } from "./legacy-files.js";
import { localDayFormatter } from "./model-lines.js";
import { TIMELINE_CHAT_ID } from "./records.js";
import {
  SqliteConversationStore,
  type SqliteConversationStoreOptions,
} from "./sqlite-conversation-store.js";
import { readTimelinePage } from "./timeline-page.js";
import { createTimelineSearch } from "./timeline-search.js";

export interface CoachTimelineWiringInput {
  readonly withChatStore: <T>(work: (store: ConversationStorePort) => Promise<T>) => Promise<T>;
  readonly planningCleanup: () => ReturnType<typeof createPlanningRequestSourceCleanup> | undefined;
  readonly onMigrated?: () => void;
  readonly changed?: SqliteConversationStoreOptions["changed"];
  readonly chat?: ChatHistoryGuard | undefined;
  readonly attachmentCleanup: (
    conversationId: string,
    attachmentIds: readonly string[],
  ) => Promise<void>;
  readonly root: string;
  readonly platform: NodeJS.Platform | undefined;
  readonly store: CoachTimelineStore;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly logger: Pick<SubsystemLogger, "debug" | "warn">;
  readonly compactionDebounceMs?: number;
  readonly eraseRetryMs?: number;
}

export interface CoachTimelineWiring {
  readonly repository: CoachTimelineRepository;
  readonly conversation: SqliteConversationStore;
  readonly cards: CoachCards;
  readonly compaction: ConversationCompactionScheduler;
  readonly terminalTurnIds: (chatId: string) => ReadonlySet<string> | undefined;
  readonly route: (jsonl: ConversationStorePort) => ConversationStorePort;
  readonly start: () => Promise<CoachTimelineMigrationState>;
  readonly stop: () => Promise<void>;
  readonly operations: CoachTimelineOperations;
  readonly conversationSearch: ConversationSearchPort;
}

const ERASE_RETRY_MS = 5_000;
const ERASE_RETRY_MAX_MS = 5 * 60_000;
const MAINTENANCE_CALLERS: ReadonlySet<string | undefined> = new Set(["compact", "flush"]);

function maintenanceCallsOn(root: string, timezone: string, day: string): number {
  const localDay = localDayFormatter(timezone);
  return readUsageLedger(root)
    .lines.filter(
      (line) =>
        line.kind === "generate" &&
        line.chatId === TIMELINE_CHAT_ID &&
        MAINTENANCE_CALLERS.has(line.caller) &&
        Number.isFinite(line.ts) &&
        localDay(line.ts) === day,
    )
    .reduce((calls, line) => calls + Math.max(1, line.steps ?? 1), 0);
}

function createWriteHold() {
  let holds = 0;
  let closed = false;
  let resume: (() => void) | undefined;
  let resumed = Promise.resolve();
  const writing = new Set<Promise<unknown>>();
  return {
    async write<T>(work: () => Promise<T>, refused: T): Promise<T> {
      while (holds > 0 && !closed) await resumed;
      if (holds > 0) return refused;
      const pending = work();
      writing.add(pending);
      try {
        return await pending;
      } finally {
        writing.delete(pending);
      }
    },
    hold() {
      if (holds++ > 0) return;
      resumed = new Promise((resolve) => {
        resume = resolve;
      });
    },
    release() {
      if (--holds === 0) resume?.();
    },
    close() {
      closed = true;
      resume?.();
    },
    settled: () => Promise.allSettled(writing),
  };
}

const CARD_NOT_MOVED: AnswerCoachCardRpcResult = {
  schemaVersion: 1,
  status: "refused",
  reason: "unknown-card",
};

function isMigrated(state: CoachTimelineMigrationState): boolean {
  return state.status === "done" || state.status === "empty";
}

function migrationResult(state: CoachTimelineMigrationState): ConversationMigrationRpcResult {
  return state.status === "failed"
    ? { schemaVersion: 1, status: "failed", failureCode: state.failureCode }
    : { schemaVersion: 1, status: state.status };
}

export async function openCoachTimeline(
  input: CoachTimelineWiringInput,
): Promise<CoachTimelineWiring> {
  const platform = input.platform ?? process.platform;
  const repository = createCoachTimelineRepository(input.store);
  const compaction = new ConversationCompactionScheduler({
    localDay: () => localDayFormatter(input.timezone())(input.now()),
    modelCallsOn: (day) => maintenanceCallsOn(input.root, input.timezone(), day),
    onError: (error) => input.logger.warn("conversation_compaction_failed", error),
    debounceMs: input.compactionDebounceMs,
  });
  const conversation = await SqliteConversationStore.open({
    repository,
    timezone: input.timezone,
    now: input.now,
    compaction,
    changed: input.changed,
  });
  const search = createTimelineSearch({
    store: input.store,
    timeline: repository,
    timezone: input.timezone,
    now: input.now,
  });
  const migrationState = async () => migrationStateOf(await repository.readMigrations());
  const coachCards = createCoachCards({ ...input, conversation });
  const cardWrites = createWriteHold();
  const writeOnceMoved = <T>(work: () => Promise<T>, otherwise: T): Promise<T> =>
    cardWrites.write(
      async () => (isMigrated(await migrationState()) ? work() : otherwise),
      otherwise,
    );
  const cards: CoachCards = {
    has: (cardId) => cardWrites.write(() => coachCards.has(cardId), true),
    openCard: (idPrefix) => cardWrites.write(() => coachCards.openCard(idPrefix), null),
    find: (cardId) => cardWrites.write(() => coachCards.find(cardId), null),
    postAfterTurn: (turnId, cardId, card) =>
      writeOnceMoved(() => coachCards.postAfterTurn(turnId, cardId, card), null),
    post: (cardId, card) => writeOnceMoved(() => coachCards.post(cardId, card), undefined),
    resolve: (cardId, resolution) =>
      writeOnceMoved(() => coachCards.resolve(cardId, resolution), undefined),
    answer: (request) => writeOnceMoved(() => coachCards.answer(request), CARD_NOT_MOVED),
  };
  const resumeWriters = (pauses: number) => {
    for (let pause = 0; pause < pauses; pause++) {
      compaction.turnEnded();
      cardWrites.release();
    }
  };
  let stopped = false;
  let strandedPauses = 0;
  let eraseRetryMs = input.eraseRetryMs ?? ERASE_RETRY_MS;
  let eraseRetry: ReturnType<typeof setTimeout> | undefined;
  let retrying: Promise<unknown> = Promise.resolve();
  const lockPausingWriters = <T>(work: () => Promise<T>): Promise<T> => {
    compaction.turnStarted();
    cardWrites.hold();
    let erasing = false;
    return withSessionLock(TIMELINE_CHAT_ID, async () => {
      try {
        await Promise.all([compaction.settled(), cardWrites.settled()]);
        return await work();
      } finally {
        erasing = await unfinishedErasure(erasure).then(
          (pending) => pending !== undefined,
          () => true,
        );
      }
    }).finally(() => {
      if (erasing) {
        strandedPauses++;
        retryEraseLater();
        return;
      }
      resumeWriters(1 + strandedPauses);
      strandedPauses = 0;
      eraseRetryMs = input.eraseRetryMs ?? ERASE_RETRY_MS;
      clearTimeout(eraseRetry);
      eraseRetry = undefined;
    });
  };
  const { chat } = input;
  const erasure: DeleteHistoryDependencies = {
    chat,
    root: input.root,
    platform,
    repository,
    store: input.store,
    timezone: input.timezone,
    now: input.now,
    migrationState,
    turnRunning: () => isSessionLockHeld(TIMELINE_CHAT_ID),
    queuedMessages: () =>
      input.withChatStore(async (store) => store.getChatQueue(TIMELINE_CHAT_ID).items.length),
    removeChatQueueIfEmpty: () =>
      input.withChatStore(async (store) => {
        const { items, accepted } = store.readChatQueue(TIMELINE_CHAT_ID);
        if (items.length > 0 || accepted !== undefined) return;
        rmSync(chatQueuePath(input.root), { force: true });
      }),
    withLock: lockPausingWriters,
    cleanupPlanningSources: async (target) => {
      const cleanup = input.planningCleanup();
      if (cleanup === undefined) throw new Error("Planning request source cleanup is unavailable.");
      await cleanup(TIMELINE_CHAT_ID, target);
    },
    cleanupAttachments: (attachmentIds) => input.attachmentCleanup(TIMELINE_CHAT_ID, attachmentIds),
    afterErase: () => {
      conversation.dropUnsavedReply();
      return conversation.refresh();
    },
  };
  const runImport = async () => {
    const state = await lockPausingWriters(async () => {
      await finishUnfinishedErasure(erasure);
      const imported = await importCoachTimeline({
        root: input.root,
        platform,
        repository,
        store: input.store,
        timezone: input.timezone(),
        now: input.now,
      });
      await conversation.refresh();
      return imported;
    });
    if (isMigrated(state)) input.onMigrated?.();
    return state;
  };
  function retryEraseLater(): void {
    if (stopped || eraseRetry !== undefined) return;
    eraseRetry = setTimeout(() => {
      eraseRetry = undefined;
      retrying = runImport().catch((error: unknown) =>
        input.logger.warn("coach_timeline_erase_retry_failed", error),
      );
    }, eraseRetryMs);
    eraseRetry.unref?.();
    eraseRetryMs = Math.min(eraseRetryMs * 2, ERASE_RETRY_MAX_MS);
  }
  async function stop(): Promise<void> {
    stopped = true;
    clearTimeout(eraseRetry);
    eraseRetry = undefined;
    cardWrites.close();
    compaction.stop();
    await Promise.all([compaction.settled(), retrying]);
  }
  const deleteThenFinishMove: CoachTimelineOperations["deleteConversationHistory"] = async (
    request,
  ) => {
    const result = await deleteConversationHistory(erasure, request.scope);
    if (result.status === "deleted" && !isMigrated(await migrationState())) {
      await runImport().catch((error: unknown) =>
        input.logger.warn("coach_timeline_move_after_delete_failed", error),
      );
    }
    return result;
  };
  return {
    repository,
    conversation,
    cards,
    compaction,
    terminalTurnIds: (chatId) =>
      chatId === TIMELINE_CHAT_ID ? conversation.terminalTurnIdSet() : undefined,
    route: (jsonl) => routeConversationStore(jsonl, conversation),
    async start() {
      const state = await runImport().catch(async (error: unknown) => {
        await stop();
        throw error;
      });
      await removeExpiredLegacyFiles({ root: input.root, platform, repository, now: input.now });
      input.logger.debug("coach_timeline_search_ready", { ...(await search.support()) });
      compaction.request();
      return state;
    },
    stop,
    operations: {
      getTimelinePage: (request) => readTimelinePage(repository, request),
      getConversationHistory: async () => ({
        schemaVersion: 1,
        ...(await repository.readHistorySummary()),
        ...(chat === undefined
          ? {}
          : {
              refusal: chat.refusal() ?? ((await chat.workoutSending()) ? "workout-sending" : null),
            }),
      }),
      deleteConversationHistory: deleteThenFinishMove,
      getConversationMigration: async () => migrationResult(await migrationState()),
      retryConversationMigration: async () => migrationResult(await runImport()),
      answerCoachCard: (request) => cards.answer(request),
      searchTimeline: search.searchTimeline,
      listTimelineDays: search.listTimelineDays,
    },
    conversationSearch: search.conversationSearch,
  };
}
