import {
  COACH_RPC_METHOD_REGISTRY,
  type CoachOperations,
  type CoachTimelineOperations,
} from "@enduragent/coach-contract";

export type ConversationRpcMethod =
  | "getTranscriptPage"
  | "listArchivedConversations"
  | "deleteArchivedConversation"
  | "getArchivedTranscriptPage"
  | keyof CoachTimelineOperations;

export type ConversationRpcOperations = Pick<
  CoachOperations,
  | "getTranscriptPage"
  | "listArchivedConversations"
  | "deleteArchivedConversation"
  | "getArchivedTranscriptPage"
> &
  Partial<CoachTimelineOperations>;

function required<T>(operation: T | undefined): T {
  if (operation === undefined)
    throw new TypeError("Conversation history operation is unavailable.");
  return operation;
}

export async function callConversationMethod(
  method: ConversationRpcMethod,
  params: unknown,
  operations: ConversationRpcOperations,
): Promise<unknown> {
  const registry = COACH_RPC_METHOD_REGISTRY;
  switch (method) {
    case "getTranscriptPage":
      return operations.getTranscriptPage(registry.getTranscriptPage.requestSchema.parse(params));
    case "listArchivedConversations":
      return operations.listArchivedConversations(
        registry.listArchivedConversations.requestSchema.parse(params),
      );
    case "deleteArchivedConversation":
      return operations.deleteArchivedConversation(
        registry.deleteArchivedConversation.requestSchema.parse(params),
      );
    case "getArchivedTranscriptPage":
      return operations.getArchivedTranscriptPage(
        registry.getArchivedTranscriptPage.requestSchema.parse(params),
      );
    case "getTimelinePage":
      return required(operations.getTimelinePage)(
        registry.getTimelinePage.requestSchema.parse(params),
      );
    case "getConversationHistory":
      return required(operations.getConversationHistory)(
        registry.getConversationHistory.requestSchema.parse(params),
      );
    case "deleteConversationHistory":
      return required(operations.deleteConversationHistory)(
        registry.deleteConversationHistory.requestSchema.parse(params),
      );
    case "getConversationMigration":
      return required(operations.getConversationMigration)(
        registry.getConversationMigration.requestSchema.parse(params),
      );
    case "retryConversationMigration":
      return required(operations.retryConversationMigration)(
        registry.retryConversationMigration.requestSchema.parse(params),
      );
    case "searchTimeline":
      return required(operations.searchTimeline)(
        registry.searchTimeline.requestSchema.parse(params),
      );
    case "listTimelineDays":
      return required(operations.listTimelineDays)(
        registry.listTimelineDays.requestSchema.parse(params),
      );
  }
}
