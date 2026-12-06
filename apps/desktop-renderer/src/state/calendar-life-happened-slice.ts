import type { LifeHappenedTap } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import { LIFE_HAPPENED_START, type LifeHappenedState } from "../calendar/life-happened-controller";
import type { EnduragentState } from "./store";

export interface LifeHappenedActions {
  open(surface: "today" | "banner"): void;
  close(): void;
  tap(option: LifeHappenedTap): void;
  keepEasy(): void;
  feelBetter(): void;
  approve(): void;
  notNow(): void;
}

export interface CalendarLifeHappenedSlice {
  readonly lifeHappened: LifeHappenedState;
  readonly lifeHappenedActions: LifeHappenedActions | null;
  setLifeHappened: (next: LifeHappenedState) => void;
  bindLifeHappenedActions: (actions: LifeHappenedActions | null) => void;
}

export const createCalendarLifeHappenedSlice: StateCreator<
  EnduragentState,
  [],
  [],
  CalendarLifeHappenedSlice
> = (set) => ({
  lifeHappened: LIFE_HAPPENED_START,
  lifeHappenedActions: null,
  setLifeHappened(next) {
    set({ lifeHappened: next });
  },
  bindLifeHappenedActions(actions) {
    set({ lifeHappenedActions: actions });
  },
});
