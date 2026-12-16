import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type {
  FreeCoachDeleteAnswer,
  FreeCoachSignInAnswer,
  FreeCoachSignOutAnswer,
} from "../free-coach/bridge";
import type { EnduragentState } from "./store";

export type FreeCoachFlowName = "sign-in" | "sign-out" | "delete";

export interface FreeCoachFlows {
  readonly offered: boolean;
  readonly running: FreeCoachFlowName | null;
  readonly signIn: FreeCoachSignInAnswer | null;
  readonly signOut: FreeCoachSignOutAnswer | null;
  readonly delete: FreeCoachDeleteAnswer | null;
  readonly buyCredits: BuyCreditsPlacement | null;
}

export const FREE_COACH_FLOWS_START: FreeCoachFlows = Object.freeze({
  offered: false,
  running: null,
  signIn: null,
  signOut: null,
  delete: null,
  buyCredits: null,
});

export interface FreeCoachActions {
  signIn(): void;
  reopen(): void;
  cancel(): void;
  signOut(): void;
  deleteAccount(): void;
  readCatalog(): void;
  buyCredits(placement: BuyCreditsPlacement): void;
  dismissBuyCredits(): void;
  chooseAnotherAi(): void;
}

export interface FreeCoachSlice {
  readonly freeCoachFlows: FreeCoachFlows;
  readonly freeCoachActions: FreeCoachActions | null;
  readonly freeCoachOwnAiRequested: boolean;
  setFreeCoachFlows: (next: FreeCoachFlows) => void;
  bindFreeCoachActions: (actions: FreeCoachActions | null) => void;
  requestFreeCoachOwnAi: () => void;
  consumeFreeCoachOwnAiRequest: () => void;
}

export function freeCoachOffered(state: Pick<EnduragentState, "freeCoachFlows">): boolean {
  return state.freeCoachFlows.offered;
}

export const createFreeCoachSlice: StateCreator<EnduragentState, [], [], FreeCoachSlice> = (
  set,
  get,
) => ({
  freeCoachFlows: FREE_COACH_FLOWS_START,
  freeCoachActions: null,
  freeCoachOwnAiRequested: false,
  setFreeCoachFlows(next) {
    set({ freeCoachFlows: next });
  },
  bindFreeCoachActions(actions) {
    set({ freeCoachActions: actions });
  },
  requestFreeCoachOwnAi() {
    set({ freeCoachOwnAiRequested: true });
  },
  consumeFreeCoachOwnAiRequest() {
    if (get().freeCoachOwnAiRequested) set({ freeCoachOwnAiRequested: false });
  },
});
