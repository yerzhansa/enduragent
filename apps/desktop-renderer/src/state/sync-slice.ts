import type { StateCreator } from "zustand";
import type { ManualSyncViewState } from "../training-context/manual-sync";
import type { EnduragentState } from "./store";

export interface SyncActions {
  request(kind: "keyboard" | "pointer"): void;
  refreshQuietly(): void;
}

export const IDLE_MANUAL_SYNC: ManualSyncViewState = Object.freeze({
  label: "Sync now" as const,
  message: "",
  disabled: false,
  busy: false,
  tone: "idle" as const,
});

export interface SyncSlice {
  readonly sync: ManualSyncViewState;
  readonly syncActions: SyncActions | null;
  readonly intervalsSignInRejected: boolean;
  readonly intervalsSignInRequested: boolean;
  setSync: (next: ManualSyncViewState) => void;
  bindSyncActions: (actions: SyncActions | null) => void;
  setIntervalsSignInRejected: (rejected: boolean) => void;
  requestIntervalsSignIn: () => void;
  consumeIntervalsSignInRequest: () => void;
}

export function intervalsSignInNeedsRenewal(
  state: Pick<EnduragentState, "intervalsSignInRejected" | "onboarding">,
): boolean {
  return (
    state.intervalsSignInRejected &&
    state.onboarding.wizard.credentialStatus["intervals-icu"] === "configured"
  );
}

export function intervalsPastedKeyRetired(state: Pick<EnduragentState, "onboarding">): boolean {
  const wizard = state.onboarding.wizard;
  return (
    wizard.credentialStatus["intervals-icu"] === "configured" &&
    wizard.credentialRuntimeStatus["intervals-icu"] === "retired"
  );
}

export const createSyncSlice: StateCreator<EnduragentState, [], [], SyncSlice> = (set, get) => ({
  sync: IDLE_MANUAL_SYNC,
  syncActions: null,
  intervalsSignInRejected: false,
  intervalsSignInRequested: false,
  setSync(next) {
    set({ sync: next });
  },
  bindSyncActions(actions) {
    set({ syncActions: actions });
  },
  setIntervalsSignInRejected(rejected) {
    set({ intervalsSignInRejected: rejected });
  },
  requestIntervalsSignIn() {
    get().setActiveView("settings");
    if (get().activeView === "settings") set({ intervalsSignInRequested: true });
  },
  consumeIntervalsSignInRequest() {
    if (get().intervalsSignInRequested) set({ intervalsSignInRequested: false });
  },
});
