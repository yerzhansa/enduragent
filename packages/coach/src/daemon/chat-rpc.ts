import {
  CHAT_WATCH_NOTIFICATION_METHOD,
  COACH_RPC_METHOD_REGISTRY,
  ChatWatchNotificationEnvelopeSchema,
  CoachTurnEventNotificationEnvelopeSchema,
  TurnEventSchema,
  serializeCoachRpcEnvelope,
  type ChatWatchEvent,
  type CoachOperations,
  type JsonRpcId,
  type TurnEvent,
} from "@enduragent/coach-contract";
import { unavailableChatAttachmentAdmission } from "../attachment-operations.js";

export const CHAT_ATTACHMENT_RPC_METHOD_NAMES = [
  "admitChatAttachment",
  "admitPastedChatAttachment",
  "getChatAttachmentComposer",
  "saveChatAttachmentDraftText",
  "removeChatAttachment",
  "retryChatAttachment",
  "selectChatAttachmentWorkout",
] as const;

export type ChatRpcMethod = (typeof CHAT_ATTACHMENT_RPC_METHOD_NAMES)[number];

export function refusedForDesktopChat(method: string, params: object): boolean {
  return "chatId" in params && params.chatId === "desktop" && method === "chat";
}

const CHAT_RPC_METHODS: ReadonlySet<string> = new Set(CHAT_ATTACHMENT_RPC_METHOD_NAMES);

export function isChatRpcMethod(method: string): method is ChatRpcMethod {
  return CHAT_RPC_METHODS.has(method);
}

export function turnEventNotification(requestId: JsonRpcId, event: TurnEvent): string {
  const parsedEvent = TurnEventSchema.parse(event);
  return serializeCoachRpcEnvelope(
    CoachTurnEventNotificationEnvelopeSchema.parse({
      jsonrpc: "2.0",
      method: "coach.turnEvent",
      params: { requestId, requestMethod: "chat", turnId: parsedEvent.turnId, event: parsedEvent },
    }),
  );
}

export function changesComposer(method: string): boolean {
  return method === "configureRuntime" || isChatRpcMethod(method);
}

export function chatWatchNotification(requestId: JsonRpcId, event: ChatWatchEvent): string {
  return serializeCoachRpcEnvelope(
    ChatWatchNotificationEnvelopeSchema.parse({
      jsonrpc: "2.0",
      method: CHAT_WATCH_NOTIFICATION_METHOD,
      params: { requestId, requestMethod: "chat.watch", event },
    }),
  );
}

function required<T>(operation: T | undefined, unavailable: string): T {
  if (operation === undefined) throw new TypeError(unavailable);
  return operation;
}

export async function callChatMethod(
  method: ChatRpcMethod,
  params: unknown,
  operations: CoachOperations,
): Promise<unknown> {
  const registry = COACH_RPC_METHOD_REGISTRY;
  switch (method) {
    case "admitChatAttachment": {
      const request = registry.admitChatAttachment.requestSchema.parse(params);
      return operations.admitChatAttachment === undefined
        ? unavailableChatAttachmentAdmission(request)
        : operations.admitChatAttachment(request);
    }
    case "admitPastedChatAttachment": {
      const request = registry.admitPastedChatAttachment.requestSchema.parse(params);
      return operations.admitPastedChatAttachment === undefined
        ? {
            selectionId: request.selectionId,
            displayName: request.displayName,
            status: "storage_failed",
            failureCode: "admission_unavailable",
            retryable: false,
          }
        : operations.admitPastedChatAttachment(request);
    }
    case "getChatAttachmentComposer":
    case "saveChatAttachmentDraftText":
    case "removeChatAttachment":
    case "retryChatAttachment":
    case "selectChatAttachmentWorkout":
      required(operations[method], "Chat attachments are unavailable.");
      return operations[method]?.(registry[method].requestSchema.parse(params) as never);
  }
}
