import type {
  WorkoutCardItem,
  WorkoutCard as WorkoutCardEntry,
  WorkoutFacts,
  WorkoutStepView,
} from "@enduragent/coach-contract";
import type { CardWorkout } from "@enduragent/core";
import type { ExecutableStep, ExecutableWorkout } from "@enduragent/kernel/trainer";
import {
  IntervalsDslError,
  intervalsTextToExecutableWorkout,
  intervalsTextToWorkoutSteps,
  intervalsWorkoutDocToExecutable,
  intervalsWorkoutInputSchema,
  serializeIntervalsWorkoutSteps,
  type IntervalsWorkoutSteps,
} from "@enduragent/sport-cycling";

type Snapshot = Extract<CardWorkout["change"], { kind: "delete" }>["reviewed"];
type SingleStep = Extract<WorkoutStepView, { kind: "step" }>;
type AuthoredStep = Exclude<IntervalsWorkoutSteps["steps"][number], { type: "set" }>;

const authoredWorkoutSchema = intervalsWorkoutInputSchema.omit({ name: true });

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

const stepOf = ({ label, seconds, intent, target, cadenceRpm }: ExecutableStep): SingleStep => ({
  kind: "step",
  label,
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

const AUTHORED_INTENT: { readonly [type in AuthoredStep["type"]]: SingleStep["intent"] } = {
  warmup: "warmup",
  interval: "work",
  recovery: "recovery",
  rest: "recovery",
  cooldown: "cooldown",
  steady: "steady",
  ramp: "steady",
  freeride: "steady",
};

function authoredTarget({ type, power }: AuthoredStep): SingleStep["target"] {
  const low = power?.low ?? power?.value;
  const high = power?.high ?? power?.value;
  if (power === undefined || low === undefined || high === undefined) return { kind: "free" };
  return type === "ramp"
    ? { kind: "ramp", unit: power.kind, from: low, to: high }
    : { kind: "steady", unit: power.kind, low, high };
}

function authoredStep(step: AuthoredStep): SingleStep {
  const { type, duration, cadence, label } = step;
  const low = cadence?.low ?? cadence?.target;
  const high = cadence?.high ?? cadence?.target;
  return {
    kind: "step",
    label: label?.trim() || null,
    seconds: Math.round(duration.unit === "seconds" ? duration.value : duration.value * 60),
    intent: AUTHORED_INTENT[type],
    target: authoredTarget(step),
    cadenceRpm: low === undefined || high === undefined ? null : { low, high },
  };
}

const authoredSteps = ({ steps }: IntervalsWorkoutSteps): WorkoutStepView[] =>
  steps.map((step) =>
    step.type === "set"
      ? {
          kind: "repeat",
          times: step.repeat,
          steps: [authoredStep(step.interval), authoredStep(step.recovery)],
        }
      : authoredStep(step),
  );

function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function stepsInText(text: string): WorkoutStepView[] {
  const lines = text.split(/\r\n|\r|\n/u);
  for (;;) {
    try {
      return stepsOf(intervalsTextToExecutableWorkout(lines.join("\n"), "Workout"));
    } catch (error) {
      const isWords = error instanceof IntervalsDslError && error.reason === "unknown_line";
      if (!isWords || error.line === null) return [];
      lines.splice(error.line - 1, 1);
    }
  }
}

function stepsWrittenByChat(text: string): WorkoutStepView[] | null {
  const steps = attempt(() => intervalsTextToWorkoutSteps(text));
  return steps !== null && serializeIntervalsWorkoutSteps(steps).description === text
    ? authoredSteps(steps)
    : null;
}

const withoutIntent = (steps: readonly WorkoutStepView[]) =>
  JSON.stringify(steps, (key, value: unknown) => (key === "intent" ? undefined : value));

function readWorkout(
  { structure, description }: Pick<Snapshot, "structure" | "description">,
  authored: unknown,
): Pick<WorkoutFacts, "steps" | "description"> {
  const reviewed = authoredWorkoutSchema.safeParse(authored);
  const text = description?.trim() ?? "";
  const written = stepsWrittenByChat(text);
  const saved = attempt(() => stepsOf(intervalsWorkoutDocToExecutable(structure, "Workout")));
  const steps = reviewed.success
    ? authoredSteps(reviewed.data)
    : (saved ?? written ?? stepsInText(text));
  const saysNoMore = written !== null && withoutIntent(written) === withoutIntent(steps);
  const [first, ...rest] = steps;
  const isWarmUp =
    rest.length > 0 &&
    first?.kind === "step" &&
    first.label === null &&
    first.target.kind === "ramp";
  return {
    steps: isWarmUp ? [{ ...first, intent: "warmup" }, ...rest] : steps,
    description: saysNoMore ? null : text || null,
  };
}

const singleSteps = (step: WorkoutStepView): SingleStep[] =>
  step.kind === "repeat" ? step.steps.flatMap(singleSteps) : [step];

function powerOf(steps: readonly WorkoutStepView[]): WorkoutFacts["power"] {
  const targets = steps.flatMap(singleSteps).flatMap(({ target }) => {
    if (target.kind === "steady") return [{ unit: target.unit, ends: [target.low, target.high] }];
    return target.kind === "ramp" ? [{ unit: target.unit, ends: [target.from, target.to] }] : [];
  });
  const unit = targets[0]?.unit;
  if (unit === undefined || targets.some((target) => target.unit !== unit)) return null;
  const amounts = targets.flatMap(({ ends }) => ends);
  return { unit, low: Math.min(...amounts), high: Math.max(...amounts) };
}

export function factsOf(workout: Omit<Snapshot, "eventId">, authored?: unknown): WorkoutFacts {
  const { steps, description } = readWorkout(workout, authored);
  return {
    name: workout.name?.slice(0, 512) || "–",
    date: workout.date,
    durationSeconds: Math.round(workout.durationSeconds ?? 0),
    trainingLoad: workout.trainingLoad,
    description,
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
  const { change, delivery } = workout;
  const authored =
    change.kind === "add"
      ? change.prepared.reviewStructure
      : change.kind === "edit"
        ? change.reviewStructure
        : undefined;
  const after = change.kind === "delete" ? null : factsOf(isOf(workout), authored);
  const asked =
    change.kind === "add"
      ? change.prepared.requestedDurationSeconds
      : change.kind === "edit"
        ? change.requestedDurationSeconds
        : undefined;
  return {
    id: change.id,
    change: CHANGE[change.kind],
    sport: change.kind === "add" ? change.prepared.sport : null,
    before: change.kind === "add" ? null : factsOf(change.reviewed),
    after,
    mismatch:
      after === null || asked === undefined || asked === after.durationSeconds
        ? null
        : { askedSeconds: asked, stepsSeconds: after.durationSeconds },
    delivery,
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
