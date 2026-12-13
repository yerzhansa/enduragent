import type { ConversationHistoryScope, DeleteHistoryRefusal } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { EnduragentState } from "./store";

export type ConversationHistorySummary =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | {
      readonly status: "ready";
      readonly messages: number;
      readonly firstLocalDay: string | null;
      readonly refusal?: DeleteHistoryRefusal | null;
    };

export type ConversationHistoryResult =
  | "deleted"
  | "busy"
  | "migration-incomplete"
  | "failed"
  | DeleteHistoryRefusal;

export interface ConversationHistoryState {
  readonly summary: ConversationHistorySummary;
  readonly deleting: boolean;
  readonly result: ConversationHistoryResult | null;
}

export interface ConversationHistoryActions {
  refresh(): void;
  erase(scope: ConversationHistoryScope): Promise<boolean>;
  dismissResult(): void;
}

export const CONVERSATION_HISTORY_START: ConversationHistoryState = Object.freeze({
  summary: Object.freeze({ status: "loading" }),
  deleting: false,
  result: null,
});

export interface ConversationHistorySlice {
  readonly conversationHistory: ConversationHistoryState;
  readonly conversationHistoryActions: ConversationHistoryActions | null;
  setConversationHistory: (next: ConversationHistoryState) => void;
  bindConversationHistoryActions: (actions: ConversationHistoryActions | null) => void;
}

export function conversationTurnBusy({
  chat,
  conversationHistory: { summary },
}: Pick<EnduragentState, "chat" | "conversationHistory">): boolean {
  const coachNamesTheReason = summary.status === "ready" && summary.refusal !== undefined;
  return (
    !coachNamesTheReason &&
    (chat.status !== "idle" || chat.queued.length > 0 || chat.retryRequired != null)
  );
}

export const createConversationHistorySlice: StateCreator<
  EnduragentState,
  [],
  [],
  ConversationHistorySlice
> = (set) => ({
  conversationHistory: CONVERSATION_HISTORY_START,
  conversationHistoryActions: null,
  setConversationHistory: (next) => set({ conversationHistory: next }),
  bindConversationHistoryActions: (actions) => set({ conversationHistoryActions: actions }),
});
