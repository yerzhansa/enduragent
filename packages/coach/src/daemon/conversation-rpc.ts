import {
  COACH_RPC_METHOD_REGISTRY,
  type CoachTimelineOperations,
} from "@enduragent/coach-contract";

export type ConversationRpcMethod = keyof CoachTimelineOperations;

export type ConversationRpcOperations = Partial<CoachTimelineOperations>;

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
    case "answerCoachCard":
      return required(operations.answerCoachCard)(
        registry.answerCoachCard.requestSchema.parse(params),
      );
  }
}
