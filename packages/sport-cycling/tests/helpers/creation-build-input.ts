import type { CreationBuildInput } from "../../src/creation-build-input.js";
import { buildCreationDraft, type CreationDraft } from "../../src/creation-draft-builder.js";

export const BOARD_WEEK: CreationBuildInput["week"] = {
  mode: "fixed",
  weeklyHoursLimit: 7,
  longestWorkoutHours: 3,
  usableWeekdays: [2, 4, 6, 7],
  baseline: "regular",
};

export function v2Input(changes: Partial<CreationBuildInput> = {}): CreationBuildInput {
  const fields = {
    goal: { kind: "focus", focus: "general", weeks: 8 },
    week: BOARD_WEEK,
    limits: { rules: [] },
    overrides: {},
    today: "1998-12-05",
    ftp: 248,
    firstDay: 1,
    ...changes,
  } satisfies Omit<CreationBuildInput, "fingerprintSource">;
  const { today: _today, ftp: _ftp, firstDay: _firstDay, ...source } = fields;
  return { ...fields, fingerprintSource: { version: 2, ...source, history: null } };
}

export function built(input: CreationBuildInput): CreationDraft {
  const result = buildCreationDraft(input);
  if (result.kind !== "draft") throw new Error(result.explanation);
  return result;
}

export function allWorkouts(draft: CreationDraft) {
  return draft.weeks.flatMap((week) => week.workouts);
}

export function weekMinutes(week: CreationDraft["weeks"][number]): number {
  return week.workouts.reduce((sum, workout) => sum + workout.minutes, 0);
}

export function intervalMinutes(workout: CreationDraft["weeks"][number]["workouts"][number]) {
  return (workout.content?.blocks ?? []).flatMap((block) =>
    block.kind === "repeat" ? [block.steps[0].seconds / 60] : [],
  );
}
