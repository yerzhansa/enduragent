import type { StateCreator } from "zustand";
import type { UsageEventsView } from "../usage-events/types";
import type { EnduragentState } from "./store";

export interface UsageActions {
  setSharing(sharing: boolean): void;
}

export interface UsageSurfaceState {
  readonly view: UsageEventsView | null;
  readonly busy: boolean;
}

export const USAGE_SURFACE_START: UsageSurfaceState = Object.freeze({
  view: null,
  busy: false,
});

export interface UsageSlice {
  readonly usage: UsageSurfaceState;
  readonly usageActions: UsageActions | null;
  readonly privacyFocusRequested: boolean;
  setUsage: (next: UsageSurfaceState) => void;
  bindUsageActions: (actions: UsageActions | null) => void;
  openPrivacySettings: () => void;
  consumePrivacyFocusRequest: () => void;
}

export function usageSharingActive(state: Pick<EnduragentState, "usage">): boolean {
  const view = state.usage.view;
  return view !== null && view.canSend && view.lock === null && view.sharing;
}

export const createUsageSlice: StateCreator<EnduragentState, [], [], UsageSlice> = (set, get) => ({
  usage: USAGE_SURFACE_START,
  usageActions: null,
  privacyFocusRequested: false,
  setUsage(next) {
    set({ usage: next });
  },
  bindUsageActions(actions) {
    set({ usageActions: actions });
  },
  openPrivacySettings() {
    get().setActiveView("settings");
    if (get().activeView === "settings") set({ privacyFocusRequested: true });
  },
  consumePrivacyFocusRequest() {
    if (get().privacyFocusRequested) set({ privacyFocusRequested: false });
  },
});
