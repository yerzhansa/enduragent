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
import { createCoachTimelineRepository, type CoachTimelineStore } from "@enduragent/kernel/store";
import type { createPlanningRequestSourceCleanup } from "../planning-request-source-cleanup.js";
import { createCoachCards, type CoachCards } from "./cards.js";
import { routeConversationStore } from "./conversation-router.js";
import {
  deleteConversationHistory,
  finishUnfinishedErasure,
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
import { SqliteConversationStore } from "./sqlite-conversation-store.js";
import { readTimelinePage } from "./timeline-page.js";
import { createTimelineSearch } from "./timeline-search.js";

export interface CoachTimelineWiringInput {
  readonly withChatStore: <T>(work: (store: ConversationStorePort) => Promise<T>) => Promise<T>;
  readonly planningCleanup: () => ReturnType<typeof createPlanningRequestSourceCleanup> | undefined;
  readonly onMigrated?: () => void;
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
}

export interface CoachTimelineWiring {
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

const MAINTENANCE_CALLERS: ReadonlySet<string | undefined> = new Set(["compact", "flush"]);

function maintenanceCallsOn(root: string, timezone: string, day: string): number {
  const localDay = localDayFormatter(timezone);
  return readUsageLedger(root)
    .lines.filter(
      (line) =>
        line.kind === "generate" &&
        MAINTENANCE_CALLERS.has(line.caller) &&
        Number.isFinite(line.ts) &&
        localDay(line.ts) === day,
    )
    .reduce((calls, line) => calls + Math.max(1, line.steps ?? 1), 0);
}

function createWriteHold() {
  let holds = 0;
  let resume: (() => void) | undefined;
  let resumed = Promise.resolve();
  const writing = new Set<Promise<unknown>>();
  return {
    async write<T>(work: () => Promise<T>): Promise<T> {
      while (holds > 0) await resumed;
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
    cardWrites.write(async () => (isMigrated(await migrationState()) ? work() : otherwise));
  const cards: CoachCards = {
    has: coachCards.has,
    openCard: coachCards.openCard,
    post: (cardId, card) => writeOnceMoved(() => coachCards.post(cardId, card), undefined),
    resolve: (cardId, resolution) =>
      writeOnceMoved(() => coachCards.resolve(cardId, resolution), undefined),
    answer: (request) => writeOnceMoved(() => coachCards.answer(request), CARD_NOT_MOVED),
  };
  const lockPausingWriters = <T>(work: () => Promise<T>): Promise<T> => {
    compaction.turnStarted();
    cardWrites.hold();
    return withSessionLock(TIMELINE_CHAT_ID, async () => {
      await Promise.all([compaction.settled(), cardWrites.settled()]);
      return work();
    }).finally(() => {
      compaction.turnEnded();
      cardWrites.release();
    });
  };
  const erasure: DeleteHistoryDependencies = {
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
        if (store.getChatQueue(TIMELINE_CHAT_ID).items.length > 0) return;
        rmSync(chatQueuePath(input.root), { force: true });
      }),
    withLock: lockPausingWriters,
    cleanupPlanningSources: async (target) => {
      const cleanup = input.planningCleanup();
      if (cleanup === undefined) throw new Error("Planning request source cleanup is unavailable.");
      await cleanup(TIMELINE_CHAT_ID, target);
    },
    cleanupAttachments: (attachmentIds) => input.attachmentCleanup(TIMELINE_CHAT_ID, attachmentIds),
    afterErase: () => conversation.refresh(),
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
  return {
    conversation,
    cards,
    compaction,
    terminalTurnIds: (chatId) =>
      chatId === TIMELINE_CHAT_ID ? conversation.terminalTurnIdSet() : undefined,
    route: (jsonl) => routeConversationStore(jsonl, conversation),
    async start() {
      const state = await runImport();
      await removeExpiredLegacyFiles({ root: input.root, platform, repository, now: input.now });
      input.logger.debug("coach_timeline_search_ready", { ...(await search.support()) });
      compaction.request();
      return state;
    },
    async stop() {
      compaction.stop();
      await compaction.settled();
    },
    operations: {
      getTimelinePage: (request) => readTimelinePage(repository, request),
      getConversationHistory: async () => ({
        schemaVersion: 1,
        ...(await repository.readHistorySummary()),
      }),
      deleteConversationHistory: (request) => deleteConversationHistory(erasure, request.scope),
      getConversationMigration: async () => migrationResult(await migrationState()),
      retryConversationMigration: async () => migrationResult(await runImport()),
      answerCoachCard: (request) => cards.answer(request),
      searchTimeline: search.searchTimeline,
      listTimelineDays: search.listTimelineDays,
    },
    conversationSearch: search.conversationSearch,
  };
}
