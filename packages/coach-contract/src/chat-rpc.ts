import { z } from "zod";
import {
  ChatQueueRunResultSchema,
  ChatQueueSnapshotSchema,
  DiscardQueuedTurnRequestSchema,
  EnqueueChatMessageRequestSchema,
  GetChatQueueRequestSchema,
  RemoveQueuedChatMessageRequestSchema,
  ResumeChatQueueRequestSchema,
  RetryQueuedTurnRequestSchema,
  RunQueuedCommandRequestSchema,
} from "./chat-queue.js";
import {
  AnswerCoachDecisionRpcParamsSchema,
  AnswerCoachDecisionRpcResultSchema,
  GetCoachDecisionRpcParamsSchema,
  GetCoachDecisionRpcResultSchema,
  ResumeCoachDecisionRpcParamsSchema,
  ResumeCoachDecisionRpcResultSchema,
  SkipCoachDecisionRpcParamsSchema,
  SkipCoachDecisionRpcResultSchema,
} from "./coach-decision.js";
import {
  ChatActParamsSchema,
  ChatActResultSchema,
  ChatWatchEventSchema,
  ChatWatchParamsSchema,
  ChatWatchResultSchema,
  type ChatActParams,
  type ChatActResult,
  type ChatWatchEvent,
  type ChatWatchParams,
  type ChatWatchResult,
} from "./desktop-chat.js";
import type { CoachEngine } from "./engine.js";

export const CHAT_QUEUE_RPC_METHOD_NAMES = [
  "enqueueChatMessage",
  "getChatQueue",
  "removeQueuedChatMessage",
  "resumeChatQueue",
  "runQueuedCommand",
  "retryQueuedTurn",
  "discardQueuedTurn",
] as const;

export const CHAT_DECISION_RPC_METHOD_NAMES = [
  "getCoachDecision",
  "answerCoachDecision",
  "skipCoachDecision",
  "resumeCoachDecision",
] as const;

export const CHAT_FEED_RPC_METHOD_NAMES = ["chat.watch", "chat.act"] as const;

export const CHAT_TURN_RPC_METHOD_NAMES = [
  "resumeChatQueue",
  "runQueuedCommand",
  "retryQueuedTurn",
  "answerCoachDecision",
  "resumeCoachDecision",
] as const;

export type ChatDecisionOperations = Partial<
  Pick<CoachEngine, (typeof CHAT_DECISION_RPC_METHOD_NAMES)[number]>
>;

export interface ChatFeedOperations {
  "chat.watch"(
    request: ChatWatchParams,
    onEvent?: (event: ChatWatchEvent) => void,
  ): Promise<ChatWatchResult>;
  "chat.act"(request: ChatActParams): Promise<ChatActResult>;
}

function chatMethod<
  Name extends string,
  Request extends z.ZodType,
  Response extends z.ZodType,
  Event extends z.ZodType,
>(wireName: Name, requestSchema: Request, responseSchema: Response, eventSchema: Event) {
  return { wireName, requestSchema, responseSchema, eventSchema } as const;
}

export function chatQueueRpcRegistry<Turn extends z.ZodType, None extends z.ZodType>(
  turnEvent: Turn,
  noEvent: None,
) {
  return {
    enqueueChatMessage: chatMethod(
      "enqueueChatMessage",
      EnqueueChatMessageRequestSchema,
      ChatQueueSnapshotSchema,
      noEvent,
    ),
    getChatQueue: chatMethod(
      "getChatQueue",
      GetChatQueueRequestSchema,
      ChatQueueSnapshotSchema,
      noEvent,
    ),
    removeQueuedChatMessage: chatMethod(
      "removeQueuedChatMessage",
      RemoveQueuedChatMessageRequestSchema,
      ChatQueueSnapshotSchema,
      noEvent,
    ),
    resumeChatQueue: chatMethod(
      "resumeChatQueue",
      ResumeChatQueueRequestSchema,
      ChatQueueRunResultSchema,
      turnEvent,
    ),
    runQueuedCommand: chatMethod(
      "runQueuedCommand",
      RunQueuedCommandRequestSchema,
      ChatQueueRunResultSchema,
      turnEvent,
    ),
    retryQueuedTurn: chatMethod(
      "retryQueuedTurn",
      RetryQueuedTurnRequestSchema,
      ChatQueueRunResultSchema,
      turnEvent,
    ),
    discardQueuedTurn: chatMethod(
      "discardQueuedTurn",
      DiscardQueuedTurnRequestSchema,
      ChatQueueSnapshotSchema,
      noEvent,
    ),
  } as const;
}

export function chatDecisionRpcRegistry<Turn extends z.ZodType, None extends z.ZodType>(
  turnEvent: Turn,
  noEvent: None,
) {
  return {
    getCoachDecision: chatMethod(
      "getCoachDecision",
      GetCoachDecisionRpcParamsSchema,
      GetCoachDecisionRpcResultSchema,
      noEvent,
    ),
    answerCoachDecision: chatMethod(
      "answerCoachDecision",
      AnswerCoachDecisionRpcParamsSchema,
      AnswerCoachDecisionRpcResultSchema,
      turnEvent,
    ),
    skipCoachDecision: chatMethod(
      "skipCoachDecision",
      SkipCoachDecisionRpcParamsSchema,
      SkipCoachDecisionRpcResultSchema,
      noEvent,
    ),
    resumeCoachDecision: chatMethod(
      "resumeCoachDecision",
      ResumeCoachDecisionRpcParamsSchema,
      ResumeCoachDecisionRpcResultSchema,
      turnEvent,
    ),
  } as const;
}

export function chatFeedRpcRegistry<None extends z.ZodType>(noEvent: None) {
  return {
    "chat.watch": chatMethod(
      "chat.watch",
      ChatWatchParamsSchema,
      ChatWatchResultSchema,
      ChatWatchEventSchema,
    ),
    "chat.act": chatMethod("chat.act", ChatActParamsSchema, ChatActResultSchema, noEvent),
  } as const;
}
