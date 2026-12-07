import type { SyncProblemCard } from "@enduragent/coach-contract";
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
  readonly intervalsSignInChecked: boolean;
  readonly intervalsSignInRequested: boolean;
  setSync: (next: ManualSyncViewState) => void;
  bindSyncActions: (actions: SyncActions | null) => void;
  setIntervalsSignInRejected: (rejected: boolean, checked: boolean) => void;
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

export function syncProblemNeedsSignIn(
  state: Pick<EnduragentState, "intervalsSignInRejected" | "intervalsSignInChecked" | "onboarding">,
  card: Pick<SyncProblemCard, "cause" | "lastGoodSyncAt">,
): boolean {
  const slot = state.onboarding.wizard.credentialStatus["intervals-icu"];
  if (state.intervalsSignInRejected && slot !== "missing") return true;
  const signInWorks =
    state.intervalsSignInChecked && slot === "configured" && card.lastGoodSyncAt !== null;
  return !signInWorks && card.cause === "sign-in-rejected";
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
  intervalsSignInChecked: false,
  intervalsSignInRequested: false,
  setSync(next) {
    set({ sync: next });
  },
  bindSyncActions(actions) {
    set({ syncActions: actions });
  },
  setIntervalsSignInRejected(rejected, checked) {
    set({ intervalsSignInRejected: rejected, intervalsSignInChecked: checked });
  },
  requestIntervalsSignIn() {
    get().setActiveView("settings");
    if (get().activeView === "settings") set({ intervalsSignInRequested: true });
  },
  consumeIntervalsSignInRequest() {
    if (get().intervalsSignInRequested) set({ intervalsSignInRequested: false });
  },
});
