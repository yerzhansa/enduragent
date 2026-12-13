import {
  CHAT_DECISION_RPC_METHOD_NAMES,
  CHAT_TURN_RPC_METHOD_NAMES,
  CHAT_WATCH_NOTIFICATION_METHOD,
  COACH_RPC_METHOD_REGISTRY,
  ChatWatchNotificationEnvelopeSchema,
  CoachTurnEventNotificationEnvelopeSchema,
  TurnEventSchema,
  serializeCoachRpcEnvelope,
  type ChatWatchEvent,
  type CoachEngine,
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
  "clearChatAttachmentDraft",
] as const;

export type ChatRpcMethod =
  | "stopChat"
  | (typeof CHAT_DECISION_RPC_METHOD_NAMES)[number]
  | (typeof CHAT_ATTACHMENT_RPC_METHOD_NAMES)[number];

type ChatTurnRpcMethod = "chat" | (typeof CHAT_TURN_RPC_METHOD_NAMES)[number];

export type ChatTurnForwarder = (method: ChatTurnRpcMethod, event: TurnEvent) => void;

const DESKTOP_CHAT_OWNED: ReadonlySet<string> = new Set([
  "chat",
  ...CHAT_DECISION_RPC_METHOD_NAMES,
]);

// C-001: the Chat module owns the desktop conversation, so only chat.watch and chat.act reach it.
export function refusedForDesktopChat(method: string, params: object): boolean {
  return "chatId" in params && params.chatId === "desktop" && DESKTOP_CHAT_OWNED.has(method);
}

const CHAT_RPC_METHODS: ReadonlySet<string> = new Set([
  "stopChat",
  ...CHAT_DECISION_RPC_METHOD_NAMES,
  ...CHAT_ATTACHMENT_RPC_METHOD_NAMES,
]);

export function isChatRpcMethod(method: string): method is ChatRpcMethod {
  return CHAT_RPC_METHODS.has(method);
}

export function turnEventNotification(
  requestId: JsonRpcId,
  requestMethod: ChatTurnRpcMethod,
  event: TurnEvent,
): string {
  const parsedEvent = TurnEventSchema.parse(event);
  return serializeCoachRpcEnvelope(
    CoachTurnEventNotificationEnvelopeSchema.parse({
      jsonrpc: "2.0",
      method: "coach.turnEvent",
      params: { requestId, requestMethod, turnId: parsedEvent.turnId, event: parsedEvent },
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

const QUEUE_UNAVAILABLE = "Chat queue is unavailable.";

export async function callChatMethod(
  method: ChatRpcMethod,
  params: unknown,
  engine: CoachEngine,
  operations: CoachOperations,
  onTurnEvent: ChatTurnForwarder,
): Promise<unknown> {
  const registry = COACH_RPC_METHOD_REGISTRY;
  switch (method) {
    case "stopChat":
      return engine.stopChat?.(registry.stopChat.requestSchema.parse(params)) ?? { stopped: false };
    case "answerCoachDecision":
    case "resumeCoachDecision":
      required(engine[method], QUEUE_UNAVAILABLE);
      return engine[method]?.(registry[method].requestSchema.parse(params) as never, (event) =>
        onTurnEvent(method, event),
      );
    case "getCoachDecision":
      return engine.getCoachDecision(registry.getCoachDecision.requestSchema.parse(params));
    case "skipCoachDecision":
      return engine.skipCoachDecision(registry.skipCoachDecision.requestSchema.parse(params));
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
    case "clearChatAttachmentDraft":
      required(operations[method], "Chat attachments are unavailable.");
      return operations[method]?.(registry[method].requestSchema.parse(params) as never);
  }
}
