import type { ChatQueueSnapshot } from "@enduragent/coach-contract";
import type { EngineHostPorts } from "../../src/host-ports.js";

export interface QueuedMessageSeed {
  readonly chatId: string;
  readonly submissionId: string;
  readonly text: string;
  readonly attachmentIds?: readonly string[];
}

export function enqueue(
  ports: Pick<EngineHostPorts, "chatStore" | "randomId">,
  { chatId, submissionId, text, attachmentIds }: QueuedMessageSeed,
): ChatQueueSnapshot {
  const store = ports.chatStore;
  if (store.enqueueChatMessage === undefined) throw new Error("Chat queue storage is missing.");
  return store.enqueueChatMessage(
    chatId,
    submissionId,
    text,
    ports.randomId(),
    ports.randomId(),
    attachmentIds,
  );
}
