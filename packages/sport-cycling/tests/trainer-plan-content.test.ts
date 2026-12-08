import { describe, expect, it } from "vitest";
import { workoutSeconds } from "@enduragent/kernel/trainer";
import type { PlanWorkoutContent } from "../../coach-contract/src/plan-workout-content.js";
import { planWorkoutContentToExecutable } from "../src/trainer/plan-content.js";
import { workoutContent } from "../src/workout-steps.js";

describe("planWorkoutContentToExecutable", () => {
  it("turns the Plan FTP test into executable steps with repeat positions and an all-out step", () => {
    const content = workoutContent("ftp-test", 60);
    if (content === undefined) throw new Error("expected FTP test content");

    const workout = planWorkoutContentToExecutable(content, "FTP test");

    expect(workout.title).toBe("FTP test");
    expect(workoutSeconds(workout)).toBe(3_600);
    expect(
      workout.steps.map((step) => [step.seconds, step.intent, step.target, step.repeat]),
    ).toEqual([
      [840, "warmup", { kind: "ramp", unit: "ftp_fraction", from: 0.45, to: 0.65 }, null],
      [
        60,
        "work",
        { kind: "steady", unit: "ftp_fraction", low: 1.1, high: 1.1 },
        { group: 1, rep: 1, reps: 2 },
      ],
      [
        120,
        "recovery",
        { kind: "steady", unit: "ftp_fraction", low: 0.5, high: 0.5 },
        { group: 1, rep: 1, reps: 2 },
      ],
      [
        60,
        "work",
        { kind: "steady", unit: "ftp_fraction", low: 1.1, high: 1.1 },
        { group: 1, rep: 2, reps: 2 },
      ],
      [
        120,
        "recovery",
        { kind: "steady", unit: "ftp_fraction", low: 0.5, high: 0.5 },
        { group: 1, rep: 2, reps: 2 },
      ],
      [300, "recovery", { kind: "steady", unit: "ftp_fraction", low: 0.5, high: 0.5 }, null],
      [1_200, "steady", { kind: "max_effort" }, null],
      [900, "cooldown", { kind: "steady", unit: "ftp_fraction", low: 0.45, high: 0.45 }, null],
    ]);
  });

  it("keeps a range target as a steady band and numbers repeat groups in order", () => {
    const content: PlanWorkoutContent = {
      version: 1,
      zone: "sweet-spot",
      load: 60,
      why: "sustained-power",
      blocks: [
        {
          kind: "repeat",
          times: 2,
          steps: [
            { part: "interval", seconds: 600, target: { kind: "range", low: 88, high: 94 } },
            { part: "recovery", seconds: 180, target: { kind: "steady", percent: 50 } },
          ],
        },
        {
          kind: "repeat",
          times: 3,
          steps: [
            { part: "interval", seconds: 60, target: { kind: "steady", percent: 105 } },
            { part: "recovery", seconds: 60, target: { kind: "steady", percent: 50 } },
          ],
        },
      ],
    };

    const workout = planWorkoutContentToExecutable(content, "Sweet spot");

    expect(workout.steps[0]?.target).toEqual({
      kind: "steady",
      unit: "ftp_fraction",
      low: 0.88,
      high: 0.94,
    });
    expect(workout.steps.map((step) => step.repeat?.group)).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    expect(workout.steps.at(-1)?.repeat).toEqual({ group: 2, rep: 3, reps: 3 });
    expect(workout.steps.every((step) => step.cues.length === 0 && step.label === null)).toBe(true);
  });

  it("converts every generated Plan workout and preserves its length", () => {
    for (const kind of ["hard", "endurance", "long", "easy"] as const) {
      for (let minutes = 30; minutes <= 240; minutes += 15) {
        const content = workoutContent(kind, minutes);
        if (content === undefined) continue;
        expect(workoutSeconds(planWorkoutContentToExecutable(content, kind))).toBe(minutes * 60);
      }
    }
  });
});
