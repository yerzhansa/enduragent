import type {
  DeleteArchivedConversationRpcParams,
  DeleteArchivedConversationRpcResult,
} from "@enduragent/coach-contract";
import type { ConversationStorePort } from "@enduragent/core";
import type { createPlanningRequestSourceCleanup } from "./planning-request-source-cleanup.js";

export interface ConversationCleanups {
  readonly withChatStore: <T>(work: (store: ConversationStorePort) => Promise<T>) => Promise<T>;
  readonly planningCleanup: () => ReturnType<typeof createPlanningRequestSourceCleanup> | undefined;
  readonly attachmentCleanup: (
    conversationId: string,
    attachmentIds: readonly string[],
  ) => Promise<void>;
}

export function createArchivedConversationDelete(
  input: ConversationCleanups,
): (request: DeleteArchivedConversationRpcParams) => Promise<DeleteArchivedConversationRpcResult> {
  return ({ boundaryRef }) =>
    input.withChatStore(async (chatStore) => {
      const manifest = chatStore.inspectArchivedConversation("desktop", boundaryRef);
      if (manifest === null) {
        return { schemaVersion: 1, status: "not-found" };
      }
      const cleanup = input.planningCleanup();
      if (cleanup === undefined) {
        throw new Error("Planning request source cleanup is unavailable.");
      }
      await cleanup("desktop", {
        messageIds: manifest.turnIds,
        attachmentIds: manifest.attachmentIds,
      });
      await input.attachmentCleanup("desktop", manifest.attachmentIds);
      const deleted = chatStore.finalizeArchivedConversationDeletion("desktop", manifest);
      return {
        schemaVersion: 1,
        status: deleted ? "deleted" : "not-found",
      };
    });
}
