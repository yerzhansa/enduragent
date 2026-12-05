import type {
  ConversationHistoryRpcResult,
  ConversationHistoryScope,
  DeleteConversationHistoryRpcResult,
} from "@enduragent/coach-contract";
import {
  CONVERSATION_HISTORY_START,
  type ConversationHistoryActions,
  type ConversationHistoryState,
} from "../state/conversation-history-slice";

export interface ConversationHistoryController extends ConversationHistoryActions {
  dispose(): void;
}

export function createConversationHistoryController(input: {
  readonly read: () => Promise<ConversationHistoryRpcResult>;
  readonly erase: (scope: ConversationHistoryScope) => Promise<DeleteConversationHistoryRpcResult>;
  readonly afterErase: () => Promise<void>;
  readonly publish: (next: ConversationHistoryState) => void;
}): ConversationHistoryController {
  let state = CONVERSATION_HISTORY_START;
  let generation = 0;
  let disposed = false;
  const publish = (next: Partial<ConversationHistoryState>): void => {
    if (disposed) return;
    state = { ...state, ...next };
    input.publish(state);
  };
  const refresh = (): void => {
    const current = ++generation;
    if (state.summary.status !== "ready") publish({ summary: { status: "loading" } });
    void input.read().then(
      (summary) => {
        if (current !== generation) return;
        publish({
          summary: {
            status: "ready",
            messages: summary.messages,
            firstLocalDay: summary.firstLocalDay,
          },
        });
      },
      () => {
        if (current === generation) publish({ summary: { status: "unavailable" } });
      },
    );
  };
  return {
    refresh,
    async erase(scope) {
      if (state.deleting) return false;
      publish({ deleting: true, result: null });
      let outcome: ConversationHistoryState["result"] = "failed";
      try {
        outcome = (await input.erase(scope)).status;
        if (outcome === "deleted") await input.afterErase();
      } catch {
        if (outcome !== "deleted") outcome = "failed";
      } finally {
        publish({ deleting: false, result: outcome });
      }
      if (outcome === "deleted") refresh();
      return outcome === "deleted";
    },
    dismissResult() {
      if (state.result !== null) publish({ result: null });
    },
    dispose() {
      disposed = true;
      generation += 1;
    },
  };
}
