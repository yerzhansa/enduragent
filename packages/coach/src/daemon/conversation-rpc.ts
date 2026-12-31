import {
  COACH_RPC_METHOD_REGISTRY,
  type COACH_TIMELINE_RPC_METHOD_NAMES,
  type CoachTimelineOperations,
} from "@enduragent/coach-contract";

export type ConversationRpcMethod = (typeof COACH_TIMELINE_RPC_METHOD_NAMES)[number];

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
    case "retryConversationMigration":
      return required(operations.retryConversationMigration)(
        registry.retryConversationMigration.requestSchema.parse(params),
      );
    case "answerCoachCard":
      return required(operations.answerCoachCard)(
        registry.answerCoachCard.requestSchema.parse(params),
      );
  }
}
