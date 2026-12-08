import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyRunnerCommand,
  createRunner,
  runnerView,
  tickRunner,
  type RunnerCommand,
  type RunnerEvent,
  type RunnerState,
  type RunnerTransition,
} from "../../src/trainer/runner.js";
import {
  isHardStep,
  workoutSeconds,
  type ExecutableStep,
  type ExecutableWorkout,
  type StepIntent,
  type StepTarget,
} from "../../src/trainer/workout.js";

const FTP = 250;
const FRACTIONS = [0.4, 0.55, 0.7, 0.84, 0.85, 0.95, 1.2, 1.5] as const;
const COMMANDS: readonly RunnerCommand[] = [
  "pause",
  "resume",
  "skip",
  "bias_up",
  "bias_down",
  "toggle_mode",
  "extend_recovery",
  "finish_as_z2",
];

const fraction = fc.constantFrom(...FRACTIONS);

const target: fc.Arbitrary<StepTarget> = fc.oneof(
  fraction.map((value): StepTarget => ({
    kind: "steady",
    unit: "ftp_fraction",
    low: value,
    high: value,
  })),
  fc
    .tuple(fraction, fraction)
    .map(([from, to]): StepTarget => ({ kind: "ramp", unit: "ftp_fraction", from, to })),
  fc
    .option(fc.integer({ min: -8, max: 12 }))
    .map((slopePercent): StepTarget => ({ kind: "free_ride", slopePercent })),
  fc.constant<StepTarget>({ kind: "max_effort" }),
);

const step: fc.Arbitrary<ExecutableStep> = fc.integer({ min: 1, max: 300 }).chain((seconds) =>
  fc.record({
    seconds: fc.constant(seconds),
    intent: fc.constantFrom<StepIntent>("warmup", "work", "recovery", "cooldown", "steady"),
    target,
    cadenceRpm: fc.constant(null),
    label: fc.constant(null),
    cues: fc.array(
      fc.nat({ max: seconds - 1 }).map((offsetSeconds) => ({ offsetSeconds, text: "cue" })),
      { maxLength: 2 },
    ),
    repeat: fc.constant(null),
  }),
);

const workoutArbitrary: fc.Arbitrary<ExecutableWorkout> = fc
  .array(step, { minLength: 1, maxLength: 12 })
  .map((steps) => ({ title: "Random", steps }));

const script = fc.array(
  fc.record({ at: fc.nat({ max: 3_000 }), command: fc.constantFrom(...COMMANDS) }),
  { maxLength: 24 },
);

function hardBlockStarts(plan: ExecutableWorkout): number[] {
  const hard = plan.steps.map((entry) => isHardStep(entry, FTP));
  return hard.flatMap((isHard, index) =>
    isHard && (index === 0 || !hard[index - 1]) ? [index] : [],
  );
}

function bridgeKeys(events: readonly RunnerEvent[]): string[] {
  return events.flatMap((event) =>
    "secondsToHard" in event ? [`${event.stepIndex}:${event.secondsToHard}`] : [],
  );
}

function expectCuesNeverRepeat(events: readonly RunnerEvent[]): void {
  const keys = bridgeKeys(events);
  expect(new Set(keys).size).toBe(keys.length);
  const byBlock = new Map<number, number[]>();
  for (const event of events) {
    if (!("secondsToHard" in event)) continue;
    byBlock.set(event.stepIndex, [...(byBlock.get(event.stepIndex) ?? []), event.secondsToHard]);
  }
  for (const offsets of byBlock.values()) {
    expect(offsets).toEqual([...offsets].sort((left, right) => right - left));
  }
  expect(events.filter((event) => event.kind === "workout_finished")).toHaveLength(1);
  expect(events.at(-1)?.kind).toBe("workout_finished");
  expect(events.filter((event) => event.kind === "hard_work_done").length).toBeLessThanOrEqual(1);
}

describe("runner properties", () => {
  it("finishes a command-free ride in exactly the workout's seconds with one cue per block slot", () => {
    fc.assert(
      fc.property(workoutArbitrary, (plan) => {
        let state = createRunner(plan, { ftpWatts: FTP });
        const events: RunnerEvent[] = [];
        const record = (transition: RunnerTransition) => {
          state = transition.state;
          events.push(...transition.events);
        };
        record(applyRunnerCommand(state, "start"));
        let ticks = 0;
        while (state.status !== "finished") {
          record(tickRunner(state));
          ticks += 1;
        }
        const blocks = hardBlockStarts(plan);
        expect(ticks).toBe(workoutSeconds(plan));
        expect(runnerView(state).elapsedSeconds).toBe(workoutSeconds(plan));
        expect(
          events.flatMap((event) => (event.kind === "step_started" ? [event.stepIndex] : [])),
        ).toEqual(plan.steps.map((_, index) => index));
        expect(
          events.flatMap((event) => (event.kind === "hard_start" ? [event.stepIndex] : [])),
        ).toEqual(blocks);
        expect(events.filter((event) => event.kind === "relief")).toHaveLength(blocks.length);
        const reliefs = events.flatMap((event, index) => (event.kind === "relief" ? [index] : []));
        const done = events.findIndex((event) => event.kind === "hard_work_done");
        expect(done).toBe(blocks.length === 0 ? -1 : (reliefs.at(-1) ?? -1) + 1);
        const starts = plan.steps.map((_, index) =>
          workoutSeconds({ ...plan, steps: plan.steps.slice(0, index) }),
        );
        for (const event of events) {
          if ("secondsToHard" in event) {
            expect(event.atSeconds + event.secondsToHard).toBe(starts[event.stepIndex]);
          }
        }
        expectCuesNeverRepeat(events);
      }),
    );
  });

  it("keeps the clock equal to workout seconds plus extensions minus skips under random commands", () => {
    fc.assert(
      fc.property(workoutArbitrary, script, (plan, commands) => {
        let state: RunnerState = createRunner(plan, { ftpWatts: FTP });
        const events: RunnerEvent[] = [];
        let extended = 0;
        let skipped = 0;
        const run = (command: RunnerCommand) => {
          const before = runnerView(state);
          const transition = applyRunnerCommand(state, command);
          if (transition.state !== state && command === "extend_recovery") extended += 60;
          if (transition.state !== state && command === "skip") {
            skipped += before.stepRemainingSeconds;
          }
          state = transition.state;
          events.push(...transition.events);
        };
        run("start");
        const lastScheduled = Math.max(-1, ...commands.map((entry) => entry.at));
        for (let tick = 0; state.status !== "finished" && tick < 20_000; tick += 1) {
          for (const entry of commands) if (entry.at === tick) run(entry.command);
          if (tick > lastScheduled && state.status === "paused") run("resume");
          const transition = tickRunner(state);
          state = transition.state;
          events.push(...transition.events);
        }
        expect(state.status).toBe("finished");
        expect(runnerView(state).elapsedSeconds).toBe(workoutSeconds(plan) + extended - skipped);
        expectCuesNeverRepeat(events);
      }),
    );
  });
});
