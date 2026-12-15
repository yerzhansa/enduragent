import type { ListPlansResult, PlanningReadModel } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { EnduragentState } from "./store";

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
    set({ planLibrary: value });
  },
  bindPlanLibraryActions(actions) {
    set({ planLibraryActions: actions });
  },
  planSurface: { status: "loading", value: null },
  setPlanSurface(value) {
    set({ planSurface: value });
  },
});
