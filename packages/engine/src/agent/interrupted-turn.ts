import type { ModelMessage } from "ai";
import type {
  ChatLineage,
  ChatStorePort,
  EngineConfig,
  TranscriptInterruptedTurnInput,
} from "../host-ports.js";
import type { SourceProvenance } from "../provenance.js";
import type { ChatMemoryFlusher } from "./chat-memory-flusher.js";
import { computeAssembledHash, promptLineageSchemaVersion } from "./prompt-lineage.js";

export function turnLineage(input: {
  readonly config: EngineConfig;
  readonly templateHash: string;
  readonly systemPrompt: string;
  readonly sent: ModelMessage[];
  readonly provenance: SourceProvenance;
}): ChatLineage {
  const { provider, model } = input.config.models.chat;
  return {
    templateHash: input.templateHash,
    assembledHash: computeAssembledHash(input.systemPrompt, input.sent),
    provider,
    model,
    lineageVersion: promptLineageSchemaVersion(input.sent),
    provenance: input.provenance,
  };
}

export async function keepInterruptedTurn(input: {
  readonly chatStore: Pick<ChatStorePort, "appendTurn">;
  readonly flusher: Pick<ChatMemoryFlusher, "markTurnPersisted">;
  readonly record: (turn: TranscriptInterruptedTurnInput) => Promise<void>;
  readonly turn: TranscriptInterruptedTurnInput;
  readonly sentAthleteText: string;
  readonly lineage: ChatLineage;
}): Promise<void> {
  const { chatId, turnId, coachText } = input.turn;
  try {
    await input.chatStore.appendTurn(
      chatId,
      input.sentAthleteText,
      coachText,
      input.lineage,
      turnId,
    );
    input.flusher.markTurnPersisted(chatId, turnId);
  } catch (error) {
    console.warn("Interrupted session persistence failed", error);
  }
  await input.record(input.turn);
}
