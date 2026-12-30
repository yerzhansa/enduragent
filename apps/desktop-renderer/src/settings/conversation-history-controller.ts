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
import { recordUsage } from "../usage-events/record";

const REFUSAL_REREAD_MS = 5_000;

const SCOPE_SENT = {
  "older-than-90-days": "90-days",
  "older-than-1-year": "1-year",
  everything: "everything",
} as const satisfies Record<ConversationHistoryScope, string>;

export interface ConversationHistoryController extends ConversationHistoryActions {
  dispose(): void;
}

export function createConversationHistoryController(input: {
  readonly read: () => Promise<ConversationHistoryRpcResult>;
  readonly erase: (scope: ConversationHistoryScope) => Promise<DeleteConversationHistoryRpcResult>;
  readonly afterErase: () => Promise<void>;
  readonly publish: (next: ConversationHistoryState) => void;
  readonly shown: () => boolean;
}): ConversationHistoryController {
  let state = CONVERSATION_HISTORY_START;
  let generation = 0;
  let disposed = false;
  let reread: ReturnType<typeof setTimeout> | undefined;
  const publish = (next: Partial<ConversationHistoryState>): void => {
    if (disposed) return;
    state = { ...state, ...next };
    input.publish(state);
  };
  const refresh = (): void => {
    const current = ++generation;
    clearTimeout(reread);
    if (state.summary.status !== "ready") publish({ summary: { status: "loading" } });
    void input.read().then(
      ({ messages, firstLocalDay, refusal }) => {
        if (current !== generation) return;
        publish({ summary: { status: "ready", messages, firstLocalDay, refusal } });
        if (refusal && input.shown()) reread = setTimeout(refresh, REFUSAL_REREAD_MS);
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
        const answer = await input.erase(scope);
        if (answer.status === "refused") {
          outcome = answer.reason;
          refresh();
        } else outcome = answer.status;
        if (outcome === "deleted") {
          recordUsage({ name: "history_deleted", properties: { scope: SCOPE_SENT[scope] } });
          await input.afterErase();
        }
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
      clearTimeout(reread);
      generation += 1;
    },
  };
}
