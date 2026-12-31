import { z } from "zod";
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

export const CHAT_FEED_RPC_METHOD_NAMES = ["chat.watch", "chat.act"] as const;

export type ChatDecisionOperations = Partial<
  Pick<
    CoachEngine,
    "getCoachDecision" | "answerCoachDecision" | "skipCoachDecision" | "resumeCoachDecision"
  >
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
