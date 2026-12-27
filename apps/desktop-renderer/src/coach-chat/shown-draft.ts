import {
  shownWorkoutGuidance,
  type PlanCreationCardModel,
  type PlanCreationDraftWorkout,
  type PlanWorkoutStep,
} from "@enduragent/coach-contract";

export type ShownWorkoutPart =
  | { readonly kind: "guidance"; readonly guidance: string }
  | {
      readonly kind: "repeat";
      readonly times: number;
      readonly step: Pick<PlanWorkoutStep, "seconds" | "target">;
    }
  | { readonly kind: "steady"; readonly step: Pick<PlanWorkoutStep, "seconds" | "target"> };

function mainStep(steps: readonly PlanWorkoutStep[]): PlanWorkoutStep | undefined {
  return [...steps]
    .filter((step) => step.part !== "warm-up" && step.part !== "cool-down")
    .sort((left, right) => right.seconds - left.seconds)[0];
}

export function shownWorkoutPart(workout: PlanCreationDraftWorkout): ShownWorkoutPart | null {
  const { content } = workout;
  if (content === undefined) {
    const guidance = shownWorkoutGuidance(workout.guidance);
    return guidance === null ? null : { kind: "guidance", guidance };
  }
  const repeat = content.blocks.find((block) => block.kind === "repeat");
  if (repeat?.kind === "repeat") {
    const [{ seconds, target }] = repeat.steps;
    return { kind: "repeat", times: repeat.times, step: { seconds, target } };
  }
  const step = mainStep(
    content.blocks.flatMap((block) => (block.kind === "step" ? [block.step] : [])),
  );
  if (step === undefined) return null;
  return { kind: "steady", step: { seconds: step.seconds, target: step.target } };
}

function shownWeek({ week: { value } }: PlanCreationCardModel) {
  if (value === null) return null;
  const { mode, weeklyHoursLimit, longestWorkoutHours } = value;
  return {
    mode,
    weeklyHoursLimit,
    longestWorkoutHours,
    days: value.mode === "fixed" ? [...value.usableWeekdays].sort((a, b) => a - b) : null,
  };
}

const known = new WeakMap<PlanCreationCardModel, string>();

export function shownDraft(model: PlanCreationCardModel | null): string | null {
  const draft = model?.draft ?? null;
  if (model === null || draft === null) return null;
  const before = known.get(model);
  if (before !== undefined) return before;
  const shown = JSON.stringify({
    answers: [
      model.goal?.kind === "event-candidate" ? null : model.goal,
      shownWeek(model),
      model.limits?.rules ?? [],
    ],
    goal: draft.goal,
    start: draft.start,
    ftp: [draft.ftp, draft.input.overrides.ftp ?? null],
    weeks: draft.weeks.map(({ number, start, end, phase, workouts }) => ({
      number,
      start,
      end,
      phase,
      workouts: workouts.map((workout) => ({
        name: workout.name,
        date: workout.date,
        minutes: workout.minutes,
        part: shownWorkoutPart(workout),
      })),
    })),
  });
  known.set(model, shown);
  return shown;
}
