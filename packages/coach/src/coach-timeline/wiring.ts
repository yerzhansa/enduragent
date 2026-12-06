import { rmSync } from "node:fs";
import type {
  CoachTimelineOperations,
  ConversationMigrationRpcResult,
} from "@enduragent/coach-contract";
import type { ConversationStorePort, SubsystemLogger } from "@enduragent/core";
import {
  isSessionLockHeld,
  withSessionLock,
  type ConversationSearchPort,
} from "@enduragent/engine";
import { createCoachTimelineRepository, type CoachTimelineStore } from "@enduragent/kernel/store";
import type { createPlanningRequestSourceCleanup } from "../planning-request-source-cleanup.js";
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
import { TIMELINE_CHAT_ID } from "./records.js";
import { SqliteConversationStore } from "./sqlite-conversation-store.js";
import { readTimelinePage } from "./timeline-page.js";
import { createTimelineSearch } from "./timeline-search.js";

export interface CoachTimelineWiringInput {
  readonly withChatStore: <T>(work: (store: ConversationStorePort) => Promise<T>) => Promise<T>;
  readonly planningCleanup: () => ReturnType<typeof createPlanningRequestSourceCleanup> | undefined;
  readonly attachmentCleanup: (
    conversationId: string,
    attachmentIds: readonly string[],
  ) => Promise<void>;
  readonly root: string;
  readonly platform: NodeJS.Platform | undefined;
  readonly store: CoachTimelineStore;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly logger: Pick<SubsystemLogger, "debug">;
}

export interface CoachTimelineWiring {
  readonly conversation: SqliteConversationStore;
  readonly terminalTurnIds: (chatId: string) => ReadonlySet<string> | undefined;
  readonly route: (jsonl: ConversationStorePort) => ConversationStorePort;
  readonly start: () => Promise<CoachTimelineMigrationState>;
  readonly operations: CoachTimelineOperations;
  readonly conversationSearch: ConversationSearchPort;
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
  const conversation = await SqliteConversationStore.open({
    repository,
    timezone: input.timezone,
    now: input.now,
  });
  const search = createTimelineSearch({
    store: input.store,
    timeline: repository,
    timezone: input.timezone,
    now: input.now,
  });
  const lock = <T>(work: () => Promise<T>): Promise<T> => withSessionLock(TIMELINE_CHAT_ID, work);
  const migrationState = async () => migrationStateOf(await repository.readMigrations());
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
    withLock: lock,
    cleanupPlanningSources: async (target) => {
      const cleanup = input.planningCleanup();
      if (cleanup === undefined) throw new Error("Planning request source cleanup is unavailable.");
      await cleanup(TIMELINE_CHAT_ID, target);
    },
    cleanupAttachments: (attachmentIds) => input.attachmentCleanup(TIMELINE_CHAT_ID, attachmentIds),
    afterErase: () => conversation.refresh(),
  };
  const runImport = () =>
    lock(async () => {
      await finishUnfinishedErasure(erasure);
      const state = await importCoachTimeline({
        root: input.root,
        platform,
        repository,
        store: input.store,
        timezone: input.timezone(),
        now: input.now,
      });
      await conversation.refresh();
      return state;
    });
  return {
    conversation,
    terminalTurnIds: (chatId) =>
      chatId === TIMELINE_CHAT_ID ? conversation.terminalTurnIdSet() : undefined,
    route: (jsonl) => routeConversationStore(jsonl, conversation),
    async start() {
      const state = await runImport();
      await removeExpiredLegacyFiles({ root: input.root, platform, repository, now: input.now });
      input.logger.debug("coach_timeline_search_ready", { ...(await search.support()) });
      return state;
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
      searchTimeline: search.searchTimeline,
      listTimelineDays: search.listTimelineDays,
    },
    conversationSearch: search.conversationSearch,
  };
}
