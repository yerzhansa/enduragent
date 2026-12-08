import { describe, expect, it } from "vitest";
import { workoutSeconds } from "@enduragent/kernel/trainer";
import {
  IntervalsDslError,
  intervalsTextToExecutableWorkout,
  intervalsTextToWorkoutSteps,
  type IntervalsDslErrorReason,
} from "../src/trainer/intervals-dsl.js";

function dslError(run: () => unknown): IntervalsDslError {
  try {
    run();
  } catch (error) {
    if (error instanceof IntervalsDslError) return error;
    throw error;
  }
  throw new Error("expected an IntervalsDslError");
}

function expectDslError(
  run: () => unknown,
  reason: IntervalsDslErrorReason,
  line: number | null,
): void {
  const error = dslError(run);
  expect({ reason: error.reason, line: error.line }).toEqual({ reason, line });
}

const sweetSpot = [
  "Warmup",
  "- 10m ramp 50-75%",
  "",
  "Main set 3x",
  "- 12m 88-94% 90rpm Sweet spot",
  "- 3m 50%",
  "",
  "Cooldown",
  "- 10m 45%",
].join("\n");

describe("intervalsTextToExecutableWorkout", () => {
  it("runs a sectioned sweet-spot workout as warmup, repeated work and recovery, and cooldown", () => {
    const workout = intervalsTextToExecutableWorkout(sweetSpot, "Sweet spot 3x12");

    expect(workout.title).toBe("Sweet spot 3x12");
    expect(workoutSeconds(workout)).toBe(600 + 3 * 900 + 600);
    expect(workout.steps[0]).toEqual({
      seconds: 600,
      intent: "warmup",
      target: { kind: "ramp", unit: "ftp_fraction", from: 0.5, to: 0.75 },
      cadenceRpm: null,
      label: null,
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
    expect(workout.steps[7]).toMatchObject({
      intent: "cooldown",
      target: { kind: "steady", unit: "ftp_fraction", low: 0.45, high: 0.45 },
    });
  });

  it("maps zones to the shared zone midpoints and watts to absolute targets", () => {
    const workout = intervalsTextToExecutableWorkout(
      "- 20m Z2\n- 10m Z3-Z4\n- 5m 200-220W\n- 5m ramp Z1-Z2\n- 1m 250w",
      "Mixed",
    );

    expect(workout.steps.map((step) => step.target)).toEqual([
      { kind: "steady", unit: "ftp_fraction", low: 0.65, high: 0.65 },
      { kind: "steady", unit: "ftp_fraction", low: 0.83, high: 0.98 },
      { kind: "steady", unit: "watts", low: 200, high: 220 },
      { kind: "ramp", unit: "ftp_fraction", from: 0.45, to: 0.65 },
      { kind: "steady", unit: "watts", low: 250, high: 250 },
    ]);
  });

  it("accepts common Intervals.icu text the serializer never writes", () => {
    const workout = intervalsTextToExecutableWorkout(
      [
        "Warm up:",
        "- Easy spin 1h 50%",
        "",
        "Main Set 2X",
        "- 5' Ramp 60%-90% 85-95rpm",
        '- 30" freeride',
        "",
        "Over-unders 2x",
        "- 1m30s 105%",
        "- 1h2m3s 95%",
        "",
        "Cool-down",
        "- 10m",
      ].join("\n"),
      "Library workout",
    );

    expect(
      workout.steps.map((step) => [step.seconds, step.intent, step.target.kind, step.label]),
    ).toEqual([
      [3_600, "warmup", "steady", "Easy spin"],
      [300, "work", "ramp", null],
      [30, "recovery", "free_ride", null],
      [300, "work", "ramp", null],
      [30, "recovery", "free_ride", null],
      [90, "work", "steady", null],
      [3_723, "recovery", "steady", null],
      [90, "work", "steady", null],
      [3_723, "recovery", "steady", null],
      [600, "cooldown", "free_ride", null],
    ]);
    expect(workout.steps[1]?.cadenceRpm).toEqual({ low: 85, high: 95 });
    expect(workout.steps[2]?.target).toEqual({ kind: "free_ride", slopePercent: null });
  });

  it("keeps a descending ramp that a cooldown text asks for", () => {
    const workout = intervalsTextToExecutableWorkout("Cooldown\n- 10m ramp 70-40%", "Down");
    expect(workout.steps[0]?.target).toEqual({
      kind: "ramp",
      unit: "ftp_fraction",
      from: 0.7,
      to: 0.4,
    });
  });

  it("turns timed text prompts into step cues", () => {
    const workout = intervalsTextToExecutableWorkout(
      "- Settle in 30^Spin up 50^Go now <!> 1m 120%",
      "Prompts",
    );
    expect(workout.steps[0]?.cues).toEqual([
      { offsetSeconds: 0, text: "Settle in" },
      { offsetSeconds: 30, text: "Spin up" },
      { offsetSeconds: 50, text: "Go now" },
    ]);
  });

  it("treats a step after a blank line without a header as main set", () => {
    const workout = intervalsTextToExecutableWorkout("Warmup\n- 5m 50%\n\n- 5m 60%", "Gap");
    expect(workout.steps.map((step) => step.intent)).toEqual(["warmup", "steady"]);
  });

  it("reads a word after ramp as a label when no range follows it", () => {
    const workout = intervalsTextToExecutableWorkout("- 60m ramp up slowly", "Label");
    expect(workout.steps[0]).toMatchObject({
      target: { kind: "free_ride", slopePercent: null },
      label: "ramp up slowly",
    });
  });
});

describe("repeat step intents", () => {
  function firstRepIntents(text: string): string[] {
    return intervalsTextToExecutableWorkout(text, "Repeat")
      .steps.filter((step) => step.repeat?.rep === 1)
      .map((step) => step.intent);
  }

  it("labels every step above the repeat's easiest step as work", () => {
    expect(firstRepIntents("Over-unders 3x\n- 2m 95%\n- 1m 105%\n- 2m 50%")).toEqual([
      "work",
      "work",
      "recovery",
    ]);
    expect(firstRepIntents("4x\n- 1m 50%\n- 3m 110%")).toEqual(["recovery", "work"]);
    expect(firstRepIntents("3x\n- 3m Z1\n- 3m Z5")).toEqual(["recovery", "work"]);
    expect(firstRepIntents("2x\n- 30s freeride\n- 1m ramp 60-90%")).toEqual(["recovery", "work"]);
    expect(firstRepIntents("2x\n- 3m 95%\n- 2m ramp 100-40%")).toEqual(["work", "recovery"]);
    expect(firstRepIntents("2x\n- 2m 200w\n- 20s 400w")).toEqual(["recovery", "work"]);
  });

  it("falls back to work first, then recovery, for a single intensity or mixed units", () => {
    expect(firstRepIntents("5x\n- 1m 120%")).toEqual(["work"]);
    expect(firstRepIntents("2x\n- 5m 90%\n- 5m 90%")).toEqual(["work", "recovery"]);
    expect(firstRepIntents("2x\n- 2m 50%\n- 3m 300w")).toEqual(["work", "recovery"]);
  });
});

describe("intervals DSL on very long lines", () => {
  it("answers a 100k-character line in linear time", () => {
    const digits = "1".repeat(100_000);
    const spaces = " ".repeat(100_000);
    const startedAt = performance.now();

    expectDslError(() => intervalsTextToExecutableWorkout(digits, "x"), "unknown_line", 1);
    expectDslError(() => intervalsTextToExecutableWorkout(`${digits}x`, "x"), "invalid_step", 1);
    expectDslError(() => intervalsTextToExecutableWorkout(`a${spaces}b`, "x"), "unknown_line", 1);
    expect(intervalsTextToExecutableWorkout(`- ${digits}<!> 10m 50%`, "x").steps[0]?.cues).toEqual([
      { offsetSeconds: 0, text: digits },
    ]);
    expect(
      intervalsTextToExecutableWorkout(`Main set${spaces}2x\n- 1m 100%`, "x").steps.map(
        (step) => step.intent,
      ),
    ).toEqual(["work", "work"]);
    expect(performance.now() - startedAt).toBeLessThan(500);
  });
});

describe("intervals DSL errors", () => {
  it("rejects an unknown line with its line number", () => {
    expectDslError(
      () => intervalsTextToExecutableWorkout("Warmup\n- 10m 50%\nGreat session today", "x"),
      "unknown_line",
      3,
    );
  });

  it("rejects heart-rate, pace and distance steps as unsupported", () => {
    expectDslError(
      () => intervalsTextToExecutableWorkout("- 10m 75% HR", "x"),
      "unsupported_step",
      1,
    );
    expectDslError(
      () => intervalsTextToExecutableWorkout("\n- 10m Z2 Pace", "x"),
      "unsupported_step",
      2,
    );
    expectDslError(
      () => intervalsTextToExecutableWorkout("- 10m 5:00/km Pace", "x"),
      "unsupported_step",
      1,
    );
    expectDslError(() => intervalsTextToExecutableWorkout("- 2km 75%", "x"), "unsupported_step", 1);
  });

  it("rejects malformed steps and repeats", () => {
    expectDslError(() => intervalsTextToExecutableWorkout("- 75%", "x"), "invalid_step", 1);
    expectDslError(() => intervalsTextToExecutableWorkout("- 0s 75%", "x"), "invalid_step", 1);
    expectDslError(() => intervalsTextToExecutableWorkout("- 10m 65-45%", "x"), "invalid_step", 1);
    expectDslError(() => intervalsTextToExecutableWorkout("- 10m 0%", "x"), "invalid_step", 1);
    expectDslError(
      () => intervalsTextToExecutableWorkout("3x\n\n- 1m 50%", "x"),
      "invalid_step",
      1,
    );
    expectDslError(
      () => intervalsTextToExecutableWorkout("101x\n- 1m 50%", "x"),
      "invalid_step",
      1,
    );
    expectDslError(
      () => intervalsTextToExecutableWorkout("- 30s 10^late <!> 5s 100%", "x"),
      "invalid_step",
      1,
    );
    expectDslError(() => intervalsTextToExecutableWorkout(" \n\n", "x"), "empty", null);
  });

  it("refuses steps shapes the serializer cannot express", () => {
    expectDslError(
      () => intervalsTextToWorkoutSteps("Main set 3x\n- 1m 120%\n- 1m 50%\n- 1m 60%"),
      "unrepresentable",
      1,
    );
    expectDslError(() => intervalsTextToWorkoutSteps("- 10m ramp 75-50%"), "unrepresentable", null);
    expectDslError(() => intervalsTextToWorkoutSteps("- 10m 250%"), "unrepresentable", null);
  });
});

describe("intervalsTextToWorkoutSteps", () => {
  it("rebuilds the serializer input for a sectioned set workout", () => {
    expect(intervalsTextToWorkoutSteps(sweetSpot)).toEqual({
      steps: [
        {
          type: "ramp",
          duration: { value: 600, unit: "seconds" },
          power: { kind: "percent_ftp", low: 50, high: 75 },
        },
        {
          type: "set",
          repeat: 3,
          interval: {
            type: "interval",
            duration: { value: 720, unit: "seconds" },
            power: { kind: "percent_ftp", low: 88, high: 94 },
            cadence: { target: 90 },
            label: "Sweet spot",
          },
          recovery: {
            type: "recovery",
            duration: { value: 180, unit: "seconds" },
            power: { kind: "percent_ftp", value: 50 },
          },
        },
        {
          type: "cooldown",
          duration: { value: 600, unit: "seconds" },
          power: { kind: "percent_ftp", value: 45 },
        },
      ],
    });
  });
});
