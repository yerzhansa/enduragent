import type { StateCreator } from "zustand";
import type { UsageEventsView } from "../usage-events/types";
import { setupDisposition } from "./onboarding-slice";
import type { EnduragentState } from "./store";

export interface UsageActions {
  acknowledge(): void;
  turnOffFromNotice(): void;
  undoTurnOff(): void;
  setSetupSharing(sharing: boolean): void;
  setSharing(sharing: boolean): void;
  noticeShown(): void;
}

export interface UsageSurfaceState {
  readonly view: UsageEventsView | null;
  readonly undoVisible: boolean;
  readonly busy: boolean;
}

export const USAGE_SURFACE_START: UsageSurfaceState = Object.freeze({
  view: null,
  undoVisible: false,
  busy: false,
});

export interface UsageSlice {
  readonly usage: UsageSurfaceState;
  readonly usageActions: UsageActions | null;
  setUsage: (next: UsageSurfaceState) => void;
  bindUsageActions: (actions: UsageActions | null) => void;
}

type UsageReadState = Pick<EnduragentState, "usage" | "onboarding" | "settings">;

export function usageNoticePending(state: Pick<EnduragentState, "usage">): boolean {
  return state.usage.view?.noticePending === true;
}

export function setupUsageNoticeVisible(state: Pick<EnduragentState, "usage">): boolean {
  const view = state.usage.view;
  return view !== null && view.canSend && !view.noticeAcknowledged;
}

export function usageNoticeCardVisible(state: UsageReadState): boolean {
  return (
    setupDisposition(state) === "satisfied" &&
    (usageNoticePending(state) || (state.usage.undoVisible && state.usage.view?.sharing === false))
  );
}

export function usageNoticeHoldsComposerSlot(
  state: UsageReadState & Pick<EnduragentState, "activeView">,
): boolean {
  return state.activeView === "chat" && usageNoticeCardVisible(state);
}

export const createUsageSlice: StateCreator<EnduragentState, [], [], UsageSlice> = (set) => ({
  usage: USAGE_SURFACE_START,
  usageActions: null,
  setUsage(next) {
    set({ usage: next });
  },
  bindUsageActions(actions) {
    set({ usageActions: actions });
  },
});
