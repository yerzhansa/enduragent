import {
  PLAN_UPCOMING_NOTES_MAX,
  type PlanAthleteNote,
  type PlanUpcomingNote,
} from "@enduragent/coach-contract";
import type { PlanWorkoutNote, PlanWorkoutRecord } from "@enduragent/kernel/planning";

export function athleteNoteOf(note: PlanWorkoutNote): PlanAthleteNote {
  return { text: note.text, savedAt: new Date(note.savedAtMs).toISOString() };
}

export function upcomingNotes(
  workouts: readonly PlanWorkoutRecord[],
  notes: ReadonlyMap<string, PlanWorkoutNote>,
  fromDateKey: number,
): { readonly upcomingNotes: PlanUpcomingNote[]; readonly upcomingNotesLeftOut: number } {
  const all = workouts
    .filter((workout) => workout.dateKey >= fromDateKey)
    .flatMap((workout) => {
      const note = notes.get(workout.id);
      return note === undefined
        ? []
        : [
            {
              planWorkoutId: workout.id,
              dateKey: workout.dateKey,
              name: workout.name,
              ...athleteNoteOf(note),
            },
          ];
    })
    .sort(
      (left, right) =>
        left.dateKey - right.dateKey || left.planWorkoutId.localeCompare(right.planWorkoutId),
    );
  return {
    upcomingNotes: all.slice(0, PLAN_UPCOMING_NOTES_MAX),
    upcomingNotesLeftOut: Math.max(0, all.length - PLAN_UPCOMING_NOTES_MAX),
  };
}
