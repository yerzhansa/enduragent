import type { StateCreator } from "zustand";
import { CUSTOM_SHEET_CLOSED, type CustomSheetState } from "../calendar/custom-workout-controller";
import type { EnduragentState } from "./store";

export interface CalendarCustomWorkoutActions {
  showInCalendar(date: string, name: string): void;
  open(eventId: number): void;
  close(): void;
  keep(): void;
  restore(): void;
  startRemove(): void;
  cancelRemove(): void;
  confirmRemove(): void;
  askCoach(draft: string): void;
}

export interface CustomTileMark {
  readonly name: string;
  readonly dateKey: number;
}

export interface CalendarCustomWorkoutSlice {
  readonly calendarCustomWorkout: CustomSheetState;
  readonly calendarCustomMark: CustomTileMark | null;
  setCalendarCustomMark: (mark: CustomTileMark | null) => void;
  readonly calendarCustomWorkoutActions: CalendarCustomWorkoutActions | null;
  setCalendarCustomWorkout: (next: CustomSheetState) => void;
  bindCalendarCustomWorkoutActions: (actions: CalendarCustomWorkoutActions | null) => void;
}

export const createCalendarCustomWorkoutSlice: StateCreator<
  EnduragentState,
  [],
  [],
  CalendarCustomWorkoutSlice
> = (set) => ({
  calendarCustomWorkout: CUSTOM_SHEET_CLOSED,
  calendarCustomWorkoutActions: null,
  calendarCustomMark: null,
  setCalendarCustomMark(mark) {
    set({ calendarCustomMark: mark });
  },
  setCalendarCustomWorkout(next) {
    set({ calendarCustomWorkout: next });
  },
  bindCalendarCustomWorkoutActions(actions) {
    set({ calendarCustomWorkoutActions: actions });
  },
});
