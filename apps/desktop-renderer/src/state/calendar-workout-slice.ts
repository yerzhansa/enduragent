import type { StateCreator } from "zustand";
import { WORKOUT_NOTE_NONE, type WorkoutNoteState } from "../calendar/note-controller";
import { WORKOUT_CARD_CLOSED, type WorkoutCardState } from "../calendar/workout-card-controller";
import type { EnduragentState } from "./store";

export interface CalendarWorkoutActions {
  open(planId: string, workoutId: string): void;
  close(): void;
  askCoach(draft: string): void;
}

export interface CalendarWorkoutNoteActions {
  type(planId: string, workoutId: string, text: string): void;
  blur(): void;
  retry(): void;
  flush(): void;
}

export interface CalendarWorkoutSlice {
  readonly calendarWorkout: WorkoutCardState;
  readonly calendarWorkoutActions: CalendarWorkoutActions | null;
  readonly calendarWorkoutNote: WorkoutNoteState;
  readonly calendarWorkoutNoteActions: CalendarWorkoutNoteActions | null;
  setCalendarWorkout: (next: WorkoutCardState) => void;
  bindCalendarWorkoutActions: (actions: CalendarWorkoutActions | null) => void;
  setCalendarWorkoutNote: (next: WorkoutNoteState) => void;
  bindCalendarWorkoutNoteActions: (actions: CalendarWorkoutNoteActions | null) => void;
}

export const createCalendarWorkoutSlice: StateCreator<
  EnduragentState,
  [],
  [],
  CalendarWorkoutSlice
> = (set) => ({
  calendarWorkout: WORKOUT_CARD_CLOSED,
  calendarWorkoutActions: null,
  calendarWorkoutNote: WORKOUT_NOTE_NONE,
  calendarWorkoutNoteActions: null,
  setCalendarWorkout(next) {
    set({ calendarWorkout: next });
  },
  bindCalendarWorkoutActions(actions) {
    set({ calendarWorkoutActions: actions });
  },
  setCalendarWorkoutNote(next) {
    set({ calendarWorkoutNote: next });
  },
  bindCalendarWorkoutNoteActions(actions) {
    set({ calendarWorkoutNoteActions: actions });
  },
});
