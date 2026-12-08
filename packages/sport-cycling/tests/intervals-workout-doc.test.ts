import { describe, expect, it } from "vitest";
import { workoutSeconds } from "@enduragent/kernel/trainer";
import { intervalsTextToExecutableWorkout } from "../src/trainer/intervals-dsl.js";
import {
  IntervalsWorkoutDocError,
  intervalsWorkoutDocToExecutable,
  type IntervalsWorkoutDocErrorReason,
} from "../src/trainer/intervals-workout-doc.js";

const sweetSpotDoc = {
  steps: [
    {
      warmup: true,
      duration: 600,
      ramp: true,
      power: { start: 50, end: 75, units: "%ftp" },
      _power: { start: 125, end: 188, units: "w" },
      text: "Warmup",
    },
    {
      reps: 3,
      text: "3x",
      duration: 2_700,
      steps: [
        {
          duration: 720,
          power: { start: 88, end: 94, units: "%ftp" },
          cadence: { value: 90, units: "rpm" },
          text: "Sweet spot",
        },
        { duration: 180, power: { value: 50, units: "%ftp" } },
      ],
    },
    { duration: 300, freeride: true },
    { duration: 30, maxeffort: true },
    { duration: 600, cooldown: true, power: { value: 2, units: "power_zone" } },
    { duration: 120, power: { start: 200, end: 220, units: "w" }, hidepower: false },
  ],
  duration: 4_350,
  ftp: 250,
  locales: [],
  options: {},
};

function docError(run: () => unknown): IntervalsWorkoutDocError {
  try {
    run();
  } catch (error) {
    if (error instanceof IntervalsWorkoutDocError) return error;
    throw error;
  }
  throw new Error("expected an IntervalsWorkoutDocError");
}

function expectDocError(doc: unknown, reason: IntervalsWorkoutDocErrorReason, path: string): void {
  const error = docError(() => intervalsWorkoutDocToExecutable(doc, "x"));
  expect({ reason: error.reason, path: error.path }).toEqual({ reason, path });
}

describe("intervalsWorkoutDocToExecutable", () => {
  it("flattens repeats, keeps ramps, labels, cadence, free ride and max effort", () => {
    const workout = intervalsWorkoutDocToExecutable(sweetSpotDoc, "Sweet spot");

    expect(workoutSeconds(workout)).toBe(4_350);
    expect(workout.steps[0]).toEqual({
      seconds: 600,
      intent: "warmup",
      target: { kind: "ramp", unit: "ftp_fraction", from: 0.5, to: 0.75 },
      cadenceRpm: null,
      label: "Warmup",
      cues: [],
      repeat: null,
    });
    expect(workout.steps[1]).toEqual({
      seconds: 720,
      intent: "work",
      target: { kind: "steady", unit: "ftp_fraction", low: 0.88, high: 0.94 },
      cadenceRpm: { low: 90, high: 90 },
      label: "Sweet spot",
      cues: [],
      repeat: { group: 1, rep: 1, reps: 3 },
    });
    expect(workout.steps.slice(1, 7).map((step) => [step.intent, step.repeat?.rep])).toEqual([
      ["work", 1],
      ["recovery", 1],
      ["work", 2],
      ["recovery", 2],
      ["work", 3],
      ["recovery", 3],
    ]);
    expect(workout.steps.slice(7).map((step) => [step.intent, step.target])).toEqual([
      ["steady", { kind: "free_ride", slopePercent: null }],
      ["steady", { kind: "max_effort" }],
      ["cooldown", { kind: "steady", unit: "ftp_fraction", low: 0.65, high: 0.65 }],
      ["steady", { kind: "steady", unit: "watts", low: 200, high: 220 }],
    ]);
  });

  it("runs the same as the Intervals.icu text that describes the same workout", () => {
    const text = [
      "Warmup",
      "- 10m ramp 50-75%",
      "",
      "3x",
      "- 12m 88-94% 90rpm",
      "- 3m 50%",
      "",
      "- 5m freeride",
      "",
      "Cooldown",
      "- 10m Z2",
    ].join("\n");
    const doc = {
      steps: [
        sweetSpotDoc.steps[0],
        sweetSpotDoc.steps[1],
        sweetSpotDoc.steps[2],
        sweetSpotDoc.steps[4],
      ],
    };
    const shape = (step: { seconds: number; intent: string; target: unknown; repeat: unknown }) => [
      step.seconds,
      step.intent,
      step.target,
      step.repeat,
    ];

    expect(intervalsWorkoutDocToExecutable(doc, "Doc").steps.map(shape)).toEqual(
      intervalsTextToExecutableWorkout(text, "Text").steps.map(shape),
    );
  });

  it("treats a step with no target as free ride and accepts null optional fields", () => {
    const workout = intervalsWorkoutDocToExecutable(
      { steps: [{ duration: 300, power: null, cadence: null, text: null, hr: null }] },
      "Spin",
    );
    expect(workout.steps[0]).toMatchObject({
      target: { kind: "free_ride", slopePercent: null },
      label: null,
    });
  });
});

describe("workout_doc repeat intents", () => {
  function percentStep(duration: number, value: number): Record<string, unknown> {
    return { duration, power: { value, units: "%ftp" } };
  }

  it("labels every step above the repeat's easiest step as work", () => {
    const workout = intervalsWorkoutDocToExecutable(
      {
        steps: [
          { reps: 3, steps: [percentStep(120, 95), percentStep(60, 105), percentStep(120, 50)] },
          { reps: 4, steps: [percentStep(60, 50), percentStep(180, 110)] },
          {
            reps: 2,
            steps: [
              { duration: 180, power: { value: 1, units: "power_zone" } },
              { duration: 180, power: { value: 5, units: "power_zone" } },
            ],
          },
        ],
      },
      "Over-unders",
    );

    expect(
      workout.steps
        .filter((step) => step.repeat?.rep === 1)
        .map((step) => [step.repeat?.group, step.intent]),
    ).toEqual([
      [1, "work"],
      [1, "work"],
      [1, "recovery"],
      [2, "recovery"],
      [2, "work"],
      [3, "recovery"],
      [3, "work"],
    ]);
  });

  it("falls back to work first, then recovery, for mixed units", () => {
    const workout = intervalsWorkoutDocToExecutable(
      {
        steps: [
          {
            reps: 2,
            steps: [percentStep(120, 50), { duration: 180, power: { value: 300, units: "w" } }],
          },
        ],
      },
      "Mixed",
    );

    expect(workout.steps.slice(0, 2).map((step) => step.intent)).toEqual(["work", "recovery"]);
  });
});

describe("workout_doc errors", () => {
  it("rejects heart-rate and pace only steps as unsupported targets", () => {
    expectDocError(
      { steps: [{ duration: 600, hr: { value: 75, units: "%lthr" } }] },
      "unsupported_target",
      "workout_doc.steps[0]",
    );
    expectDocError(
      { steps: [{ duration: 600, pace: { start: 330, end: 376, units: "secs/km" } }] },
      "unsupported_target",
      "workout_doc.steps[0]",
    );
  });

  it("rejects power units it does not know", () => {
    expectDocError(
      { steps: [{ duration: 600, power: { value: 95, units: "%mmp" } }] },
      "unsupported_target",
      "workout_doc.steps[0].power.units",
    );
  });

  it("rejects distance steps and nested repeats", () => {
    expectDocError(
      { steps: [{ distance: 1_000, duration: 220, power: { value: 90, units: "%ftp" } }] },
      "unsupported_step",
      "workout_doc.steps[0]",
    );
    expectDocError(
      {
        steps: [
          {
            reps: 2,
            steps: [
              { duration: 60, power: { value: 120, units: "%ftp" } },
              { reps: 2, steps: [{ duration: 30, power: { value: 50, units: "%ftp" } }] },
            ],
          },
        ],
      },
      "unsupported_step",
      "workout_doc.steps[0].steps[1]",
    );
  });

  it("rejects malformed documents with the path of the bad value", () => {
    expectDocError(null, "invalid_shape", "workout_doc");
    expectDocError({ steps: [] }, "invalid_shape", "workout_doc.steps");
    expectDocError(
      { steps: [{ duration: 60, cadence: { value: 90, units: "spm" } }] },
      "invalid_shape",
      "workout_doc.steps[0].cadence.units",
    );
    expectDocError(
      { steps: [{ duration: 60, ramp: true, power: { value: 90, units: "%ftp" } }] },
      "invalid_shape",
      "workout_doc.steps[0].power",
    );
    expectDocError(
      { steps: [{ duration: 60, power: { value: 9, units: "power_zone" } }] },
      "invalid_shape",
      "workout_doc.steps[0].power.value",
    );
    expectDocError(
      { steps: [{ reps: 0, steps: [{ duration: 60 }] }] },
      "invalid_shape",
      "workout_doc.steps[0].reps",
    );
    expectDocError(
      { steps: [{ power: { value: 90, units: "%ftp" } }] },
      "invalid_shape",
      "workout_doc.steps[0].duration",
    );
    expectDocError(
      { steps: [{ duration: 60, power: { value: -5, units: "w" } }] },
      "invalid_shape",
      "workout_doc.steps[0].power.value",
    );
  });
});
