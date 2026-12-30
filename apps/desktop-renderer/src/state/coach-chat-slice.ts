import type { ChatAction, ReadPlanChangeResult } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { DesktopCoachClient } from "../coach-client";
import { EMPTY_CHAT, type ChatSurface } from "../coach-chat/state";
import { freeCoachKeyed } from "../onboarding/coach-setup";
import type { RendererUsageEvent } from "../usage-events/types";
import type { EnduragentState } from "./store";

export interface CoachChatActions {
  type(text: string): void;
  addText(text: string): void;
  send(text: string, attachmentIds: readonly string[]): boolean;
  remove(submissionId: string): void;
  act(key: string, action: ChatAction): Promise<boolean>;
  checkAi(): Promise<void>;
  ask<T>(key: string, request: (client: DesktopCoachClient) => Promise<T>): Promise<T | null>;
  readPlanChange(changeId: string): Promise<ReadPlanChangeResult | null>;
  startPlanCreation(): void;
  addFiles(from: "choose" | "paste"): void;
  dismissFile(selectionId: string): void;
  loadOlder(): Promise<void>;
  loadTo(seq: number): Promise<void>;
  open(): void;
  moveOldMessages(): void;
  record(event: RendererUsageEvent): void;
}

export interface ComposerPrefill {
  readonly text: string;
  readonly revision: number;
}

export interface CoachChatSlice {
  readonly coachChat: ChatSurface;
  readonly coachChatActions: CoachChatActions | null;
  readonly composerPrefill: ComposerPrefill | null;
  showCoachChat: (change: Partial<ChatSurface>) => void;
  bindCoachChatActions: (actions: CoachChatActions | null) => void;
  requestComposerPrefill: (text: string) => void;
  clearComposerPrefill: (revision: number) => void;
}

export const createCoachChatSlice: StateCreator<EnduragentState, [], [], CoachChatSlice> = (
  set,
  get,
) => ({
  coachChat: EMPTY_CHAT,
  coachChatActions: null,
  composerPrefill: null,
  showCoachChat(change) {
    set((state) => {
      const coachChat = { ...state.coachChat, ...change };
      const before = state.coachChat.state?.freeCoach;
      const keyedNow =
        !state.onboarding.readiness.provider &&
        before !== undefined &&
        !freeCoachKeyed(before) &&
        freeCoachKeyed(coachChat.state?.freeCoach) &&
        state.coachSetupConnectedAt.ai === null;
      if (!keyedNow) return { coachChat };
      return {
        coachChat,
        coachSetupConnectedAt: { ...state.coachSetupConnectedAt, ai: Date.now() },
      };
    });
  },
  bindCoachChatActions(actions) {
    set({ coachChatActions: actions });
  },
  requestComposerPrefill(text) {
    set({ composerPrefill: { text, revision: (get().composerPrefill?.revision ?? 0) + 1 } });
  },
  clearComposerPrefill(revision) {
    if (get().composerPrefill?.revision === revision) set({ composerPrefill: null });
  },
});
