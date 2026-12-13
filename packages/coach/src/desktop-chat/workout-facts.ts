import type {
  WorkoutCardItem,
  WorkoutCard as WorkoutCardEntry,
  WorkoutFacts,
  WorkoutStepView,
} from "@enduragent/coach-contract";
import type { CardWorkout } from "@enduragent/core";
import type { ExecutableStep, ExecutableWorkout } from "@enduragent/kernel/trainer";
import {
  intervalsTextToExecutableWorkout,
  intervalsWorkoutDocToExecutable,
} from "@enduragent/sport-cycling";

type Snapshot = Extract<CardWorkout["change"], { kind: "delete" }>["reviewed"];
type SingleStep = Extract<WorkoutStepView, { kind: "step" }>;

function targetOf(target: ExecutableStep["target"]): SingleStep["target"] {
  if (target.kind === "free_ride") return { kind: "free" };
  if (target.kind === "max_effort") return { kind: "max" };
  const inWatts = target.unit === "watts";
  const unit = inWatts ? "watts" : "percent_ftp";
  const amount = (value: number) => (inWatts ? value : Math.round(value * 1_000) / 10);
  return target.kind === "steady"
    ? { kind: "steady", unit, low: amount(target.low), high: amount(target.high) }
    : { kind: "ramp", unit, from: amount(target.from), to: amount(target.to) };
}

const stepOf = ({ seconds, intent, target, cadenceRpm }: ExecutableStep): SingleStep => ({
  kind: "step",
  seconds: Math.round(seconds),
  intent,
  target: targetOf(target),
  cadenceRpm,
});

function stepsOf({ steps }: ExecutableWorkout): WorkoutStepView[] {
  const shown: WorkoutStepView[] = [];
  for (const [index, step] of steps.entries()) {
    const { repeat } = step;
    if (repeat === null) shown.push(stepOf(step));
    else if (steps[index - 1]?.repeat?.group !== repeat.group) {
      const once = steps.filter((other) => other.repeat?.group === repeat.group);
      const first = once.filter((other) => other.repeat?.rep === 1);
      shown.push({ kind: "repeat", times: repeat.reps, steps: first.map(stepOf) });
    }
  }
  return shown;
}

/** A strength workout and a text of the athlete have no steps that the app can read. */
function readSteps(structure: unknown, description: string): WorkoutStepView[] {
  for (const read of [
    () => intervalsWorkoutDocToExecutable(structure, "Workout"),
    () => intervalsTextToExecutableWorkout(description, "Workout"),
  ]) {
    try {
      return stepsOf(read());
    } catch {
      continue;
    }
  }
  return [];
}

function powerOf(steps: readonly WorkoutStepView[]): WorkoutFacts["power"] {
  const watts = steps
    .flatMap((step) => (step.kind === "repeat" ? step.steps : [step]))
    .flatMap((step) =>
      step.kind === "step" &&
      (step.intent === "work" || step.intent === "steady") &&
      step.target.kind === "steady" &&
      step.target.unit === "watts"
        ? [step.target]
        : [],
    );
  if (watts.length === 0) return null;
  return {
    low: Math.min(...watts.map(({ low }) => low)),
    high: Math.max(...watts.map(({ high }) => high)),
  };
}

function factsOf(
  workout: Pick<Snapshot, "date" | "name" | "durationSeconds" | "description" | "structure">,
): WorkoutFacts {
  const steps = readSteps(workout.structure, workout.description ?? "");
  return {
    name: workout.name?.slice(0, 512) || "–",
    date: workout.date,
    durationSeconds: Math.round(workout.durationSeconds ?? 0),
    power: powerOf(steps),
    steps,
  };
}

const CHANGE = { add: "create", edit: "change", delete: "delete" } as const;

const isOf = ({ change }: CardWorkout) =>
  change.kind === "add"
    ? change.prepared
    : change.kind === "edit"
      ? change.desired
      : change.reviewed;

export function cardItem(workout: CardWorkout): WorkoutCardItem {
  const { change, sent } = workout;
  const after = change.kind === "delete" ? null : factsOf(isOf(workout));
  const asked =
    change.kind === "add"
      ? change.prepared.requestedDurationSeconds
      : change.kind === "edit"
        ? change.requestedDurationSeconds
        : undefined;
  return {
    id: change.id,
    change: CHANGE[change.kind],
    before: change.kind === "add" ? null : factsOf(change.reviewed),
    after,
    mismatch:
      after === null || asked === undefined || asked === after.durationSeconds
        ? null
        : { askedSeconds: asked, stepsSeconds: after.durationSeconds },
    sent,
  };
}

export function cardLine(workout: CardWorkout): WorkoutCardEntry["workouts"][number] {
  const { name, date, durationSeconds } = isOf(workout);
  return {
    change: CHANGE[workout.change.kind],
    name: name?.slice(0, 512) || "–",
    date,
    durationS: Math.round(durationSeconds ?? 0),
  };
}
