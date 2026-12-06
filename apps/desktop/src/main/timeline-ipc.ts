import { connectCoachClient, type CoachClient } from "@enduragent/coach-client";
import {
  AnswerCoachCardRpcParamsSchema,
  AnswerCoachCardRpcResultSchema,
  ConversationHistoryRpcResultSchema,
  ConversationMigrationRpcParamsSchema,
  ConversationMigrationRpcResultSchema,
  DeleteConversationHistoryRpcParamsSchema,
  DeleteConversationHistoryRpcResultSchema,
  GetTimelinePageRpcParamsSchema,
  GetTimelinePageRpcResultSchema,
  ListTimelineDaysRpcParamsSchema,
  ListTimelineDaysRpcResultSchema,
  SearchTimelineRpcParamsSchema,
  SearchTimelineRpcResultSchema,
  type CoachTimelineOperations,
} from "@enduragent/coach-contract";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import type { ZodType } from "zod";
import {
  DESKTOP_ANSWER_COACH_CARD_CHANNEL,
  DESKTOP_CONVERSATION_HISTORY_CHANNEL,
  DESKTOP_CONVERSATION_MIGRATION_CHANNEL,
  DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL,
  DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL,
  DESKTOP_SEARCH_TIMELINE_CHANNEL,
  DESKTOP_TIMELINE_DAYS_CHANNEL,
  DESKTOP_TIMELINE_PAGE_CHANNEL,
} from "./constants.js";
import { isTrustedConnectionRequest } from "./security.js";

export type DesktopTimelineClient = CoachTimelineOperations;

export function createConnectionTimelineClient(
  connection: Readonly<{
    url: `ws://127.0.0.1:${number}/rpc`;
    token: string;
    athleteHome: string;
  }>,
  connect: typeof connectCoachClient = connectCoachClient,
): DesktopTimelineClient {
  const call = async <T>(operation: (client: CoachClient) => Promise<T>): Promise<T> => {
    const client = await connect({
      url: connection.url,
      token: connection.token,
      expectedAthleteHome: connection.athleteHome,
    });
    try {
      return await operation(client);
    } finally {
      await client.close();
    }
  };
  return {
    getTimelinePage: (request) => call((client) => client.call("getTimelinePage", request)),
    getConversationHistory: (request) =>
      call((client) => client.call("getConversationHistory", request)),
    deleteConversationHistory: (request) =>
      call((client) => client.call("deleteConversationHistory", request)),
    getConversationMigration: (request) =>
      call((client) => client.call("getConversationMigration", request)),
    retryConversationMigration: (request) =>
      call((client) => client.call("retryConversationMigration", request)),
    searchTimeline: (request) => call((client) => client.call("searchTimeline", request)),
    listTimelineDays: (request) => call((client) => client.call("listTimelineDays", request)),
    answerCoachCard: (request) => call((client) => client.call("answerCoachCard", request)),
  };
}

function timelineHandler<Request, Result>(
  currentWindow: () => BrowserWindow | undefined,
  requestSchema: ZodType<Request>,
  resultSchema: ZodType<Result>,
  run: (request: Request) => Promise<Result>,
  expectedArguments: 0 | 1,
): (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<Result> {
  return async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!isTrustedConnectionRequest(event, currentWindow())) {
      throw new Error("untrusted desktop timeline request");
    }
    const parsed =
      args.length === expectedArguments
        ? requestSchema.safeParse(expectedArguments === 0 ? {} : args[0])
        : undefined;
    if (parsed === undefined || !parsed.success) {
      throw new TypeError("invalid desktop timeline request");
    }
    try {
      return resultSchema.parse(await run(parsed.data));
    } catch {
      throw new TypeError("desktop timeline unavailable");
    }
  };
}

export function installDesktopTimelineIpc(input: {
  readonly ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  readonly currentWindow: () => BrowserWindow | undefined;
  readonly run: <T>(operation: (client: DesktopTimelineClient) => Promise<T>) => Promise<T>;
}): () => void {
  const handlers = [
    [
      DESKTOP_TIMELINE_PAGE_CHANNEL,
      timelineHandler(
        input.currentWindow,
        GetTimelinePageRpcParamsSchema,
        GetTimelinePageRpcResultSchema,
        (request) => input.run((client) => client.getTimelinePage(request)),
        1,
      ),
    ],
    [
      DESKTOP_CONVERSATION_HISTORY_CHANNEL,
      timelineHandler(
        input.currentWindow,
        ConversationMigrationRpcParamsSchema,
        ConversationHistoryRpcResultSchema,
        (request) => input.run((client) => client.getConversationHistory(request)),
        0,
      ),
    ],
    [
      DESKTOP_DELETE_CONVERSATION_HISTORY_CHANNEL,
      timelineHandler(
        input.currentWindow,
        DeleteConversationHistoryRpcParamsSchema,
        DeleteConversationHistoryRpcResultSchema,
        (request) => input.run((client) => client.deleteConversationHistory(request)),
        1,
      ),
    ],
    [
      DESKTOP_CONVERSATION_MIGRATION_CHANNEL,
      timelineHandler(
        input.currentWindow,
        ConversationMigrationRpcParamsSchema,
        ConversationMigrationRpcResultSchema,
        (request) => input.run((client) => client.getConversationMigration(request)),
        0,
      ),
    ],
    [
      DESKTOP_RETRY_CONVERSATION_MIGRATION_CHANNEL,
      timelineHandler(
        input.currentWindow,
        ConversationMigrationRpcParamsSchema,
        ConversationMigrationRpcResultSchema,
        (request) => input.run((client) => client.retryConversationMigration(request)),
        0,
      ),
    ],
    [
      DESKTOP_SEARCH_TIMELINE_CHANNEL,
      timelineHandler(
        input.currentWindow,
        SearchTimelineRpcParamsSchema,
        SearchTimelineRpcResultSchema,
        (request) => input.run((client) => client.searchTimeline(request)),
        1,
      ),
    ],
    [
      DESKTOP_TIMELINE_DAYS_CHANNEL,
      timelineHandler(
        input.currentWindow,
        ListTimelineDaysRpcParamsSchema,
        ListTimelineDaysRpcResultSchema,
        (request) => input.run((client) => client.listTimelineDays(request)),
        1,
      ),
    ],
    [
      DESKTOP_ANSWER_COACH_CARD_CHANNEL,
      timelineHandler(
        input.currentWindow,
        AnswerCoachCardRpcParamsSchema,
        AnswerCoachCardRpcResultSchema,
        (request) => input.run((client) => client.answerCoachCard(request)),
        1,
      ),
    ],
  ] as const;
  for (const [channel, handler] of handlers) input.ipcMain.handle(channel, handler);
  return () => {
    for (const [channel] of handlers) input.ipcMain.removeHandler(channel);
  };
}
