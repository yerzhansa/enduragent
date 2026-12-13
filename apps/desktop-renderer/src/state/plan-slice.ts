import { mainChatPendingChange } from "../calendar/life-happened";
import type { ListPlansResult, PlanningReadModel } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { EnduragentState } from "./store";
import { PLAN_CHANGES_PAUSED_NOTICE, PLAN_CHANGES_RESUMED_NOTICE } from "../plan/plan-change-view";

export type PlanReadSurfaceState =
  | { readonly status: "loading"; readonly value: null }
  | { readonly status: "ready"; readonly value: PlanningReadModel }
  | { readonly status: "unavailable"; readonly value: PlanningReadModel | null };

export type PlanLibraryState =
  | { readonly status: "loading"; readonly value: null }
  | { readonly status: "ready"; readonly value: ListPlansResult }
  | { readonly status: "unavailable"; readonly value: ListPlansResult | null };

export interface PlanLibraryActions {
  refresh(): Promise<void>;
  changeInChat(): void;
}

export interface PlanSlice {
  readonly planSurface: PlanReadSurfaceState;
  readonly planLibrary: PlanLibraryState;
  readonly planLibraryActions: PlanLibraryActions | null;
  setPlanLibrary: (value: PlanLibraryState) => void;
  bindPlanLibraryActions: (actions: PlanLibraryActions | null) => void;
  setPlanSurface: (value: PlanReadSurfaceState) => void;
}

export const createPlanSlice: StateCreator<EnduragentState, [], [], PlanSlice> = (set) => ({
  planLibrary: { status: "loading", value: null },
  planLibraryActions: null,
  setPlanLibrary(value) {
    set((state) => {
      if (value.status !== "ready") return { planLibrary: value };
      const activePlanId = value.value.active?.planId;
      const surfaceOpen =
        activePlanId !== undefined &&
        ((state.planChange.open && state.planChange.planId === activePlanId) ||
          value.value.changes.some(mainChatPendingChange));
      if (!surfaceOpen) return { planLibrary: value };
      if (value.value.changesPaused !== null) {
        return {
          planLibrary: value,
          planChange: {
            ...state.planChange,
            error: null,
            notice: PLAN_CHANGES_PAUSED_NOTICE,
          },
        };
      }
      const wasPaused =
        state.planChange.notice === PLAN_CHANGES_PAUSED_NOTICE ||
        (state.planLibrary.status === "ready" && state.planLibrary.value.changesPaused !== null);
      return {
        planLibrary: value,
        ...(wasPaused
          ? { planChange: { ...state.planChange, notice: PLAN_CHANGES_RESUMED_NOTICE } }
          : {}),
      };
    });
  },
  bindPlanLibraryActions(actions) {
    set({ planLibraryActions: actions });
  },
  planSurface: { status: "loading", value: null },
  setPlanSurface(value) {
    set({ planSurface: value });
  },
});
