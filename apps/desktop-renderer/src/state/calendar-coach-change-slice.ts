import type { StateCreator } from "zustand";
import type { CoachChangeChoice } from "../calendar/coach-change-controller";
import type { EnduragentState } from "./store";

export interface CoachChangeActions {
  approve(choice: CoachChangeChoice): void;
}

export interface CalendarCoachChangeSlice {
  readonly coachChangeActions: CoachChangeActions | null;
  bindCoachChangeActions: (actions: CoachChangeActions | null) => void;
}

export const createCalendarCoachChangeSlice: StateCreator<
  EnduragentState,
  [],
  [],
  CalendarCoachChangeSlice
> = (set) => ({
  coachChangeActions: null,
  bindCoachChangeActions(actions) {
    set({ coachChangeActions: actions });
  },
});
