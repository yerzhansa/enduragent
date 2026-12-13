import type { ChatAction, ReadPlanChangeResult } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { DesktopCoachClient } from "../coach-client";
import { EMPTY_CHAT, type ChatSurface } from "../coach-chat/state";
import type { EnduragentState } from "./store";

export interface CoachChatActions {
  type(text: string): void;
  addText(text: string): void;
  send(text: string, attachmentIds: readonly string[]): boolean;
  remove(submissionId: string): void;
  act(key: string, action: ChatAction): Promise<boolean>;
  ask<T>(key: string, request: (client: DesktopCoachClient) => Promise<T>): Promise<T | null>;
  readPlanChange(changeId: string): Promise<ReadPlanChangeResult | null>;
  startPlanCreation(): void;
  addFiles(from: "choose" | "paste"): void;
  dismissFile(selectionId: string): void;
  loadOlder(): Promise<void>;
  loadTo(seq: number): Promise<void>;
  open(): void;
  moveOldMessages(): void;
}

export interface CoachChatSlice {
  readonly coachChat: ChatSurface;
  readonly coachChatActions: CoachChatActions | null;
  showCoachChat: (change: Partial<ChatSurface>) => void;
  bindCoachChatActions: (actions: CoachChatActions | null) => void;
}

export const createCoachChatSlice: StateCreator<EnduragentState, [], [], CoachChatSlice> = (
  set,
) => ({
  coachChat: EMPTY_CHAT,
  coachChatActions: null,
  showCoachChat(change) {
    set((state) => ({ coachChat: { ...state.coachChat, ...change } }));
  },
  bindCoachChatActions(actions) {
    set({ coachChatActions: actions });
  },
});
