import type { IpcRenderer } from "electron";
import {
  AnswerCoachCardRpcParamsSchema,
  AnswerCoachCardRpcResultSchema,
  ConversationHistoryRpcResultSchema,
  ConversationHistoryScopeSchema,
  ConversationMigrationRpcResultSchema,
  DeleteConversationHistoryRpcResultSchema,
  GetTimelinePageRpcParamsSchema,
  GetTimelinePageRpcResultSchema,
  ListTimelineDaysRpcParamsSchema,
  ListTimelineDaysRpcResultSchema,
  SearchTimelineRpcParamsSchema,
  SearchTimelineRpcResultSchema,
} from "@enduragent/coach-contract";
import {
  DESKTOP_ANSWER_COACH_CARD_CHANNEL,
  DESKTOP_CONVERSATION_HISTORY_CHANNEL,
  DESKTOP_CONVERSATION_MIGRATION_CHANNEL,
  DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL,
  DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL,
  DESKTOP_SEARCH_TIMELINE_CHANNEL,
  DESKTOP_TIMELINE_DAYS_CHANNEL,
  DESKTOP_TIMELINE_PAGE_CHANNEL,
} from "../main/constants.js";
import { parsedResult, requireZeroArguments } from "./shape.js";

export function createTimelineBridge(ipcRenderer: Pick<IpcRenderer, "invoke">) {
  return {
    getTimelinePage: async (input: unknown, ...args: unknown[]) => {
      requireZeroArguments(args);
      const request = parsedResult(GetTimelinePageRpcParamsSchema, input);
      return parsedResult(
        GetTimelinePageRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_TIMELINE_PAGE_CHANNEL, request),
      );
    },
    searchTimeline: async (input: unknown, ...args: unknown[]) => {
      requireZeroArguments(args);
      const request = parsedResult(SearchTimelineRpcParamsSchema, input);
      return parsedResult(
        SearchTimelineRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_SEARCH_TIMELINE_CHANNEL, request),
      );
    },
    listTimelineDays: async (input: unknown, ...args: unknown[]) => {
      requireZeroArguments(args);
      const request = parsedResult(ListTimelineDaysRpcParamsSchema, input);
      return parsedResult(
        ListTimelineDaysRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_TIMELINE_DAYS_CHANNEL, request),
      );
    },
    answerCoachCard: async (input: unknown, ...args: unknown[]) => {
      requireZeroArguments(args);
      const request = parsedResult(AnswerCoachCardRpcParamsSchema, input);
      return parsedResult(
        AnswerCoachCardRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_ANSWER_COACH_CARD_CHANNEL, request),
      );
    },
    getConversationHistory: async (...args: unknown[]) => {
      requireZeroArguments(args);
      return parsedResult(
        ConversationHistoryRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_CONVERSATION_HISTORY_CHANNEL),
      );
    },
    deleteConversationHistory: async (scope: unknown, ...args: unknown[]) => {
      requireZeroArguments(args);
      return parsedResult(
        DeleteConversationHistoryRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL, {
          scope: parsedResult(ConversationHistoryScopeSchema, scope),
        }),
      );
    },
    getConversationMigration: async (...args: unknown[]) => {
      requireZeroArguments(args);
      return parsedResult(
        ConversationMigrationRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_CONVERSATION_MIGRATION_CHANNEL),
      );
    },
    retryConversationMigration: async (...args: unknown[]) => {
      requireZeroArguments(args);
      return parsedResult(
        ConversationMigrationRpcResultSchema,
        await ipcRenderer.invoke(DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL),
      );
    },
  };
}
