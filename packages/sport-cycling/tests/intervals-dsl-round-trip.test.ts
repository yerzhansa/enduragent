import { describe, expect, it } from "vitest";
import { workoutSeconds } from "@enduragent/kernel/trainer";
import {
  serializeIntervalsWorkoutSteps,
  type IntervalsWorkoutSteps,
} from "../src/intervals-serializer.js";
import {
  intervalsTextToExecutableWorkout,
  intervalsTextToWorkoutSteps,
} from "../src/trainer/intervals-dsl.js";
import { planWorkoutContentToExecutable } from "../src/trainer/plan-content.js";
import { intervalsStepsText, workoutContent } from "../src/workout-steps.js";

type Step = IntervalsWorkoutSteps["steps"][number];
type SimpleStep = Exclude<Step, { readonly type: "set" }>;

const minutes = (value: number) => ({ value, unit: "minutes" as const });
const seconds = (value: number) => ({ value, unit: "seconds" as const });

const fixtures: readonly IntervalsWorkoutSteps[] = [
  {
    steps: [
      {
        type: "warmup",
        duration: minutes(10),
        power: { kind: "percent_ftp", low: 50, high: 65 },
        cadence: { low: 85, high: 95 },
      },
      {
        type: "steady",
        duration: minutes(70),
        power: { kind: "percent_ftp", low: 56, high: 75 },
        cadence: { low: 85, high: 95 },
      },
      {
        type: "cooldown",
        duration: minutes(10),
        power: { kind: "percent_ftp", value: 50 },
        cadence: { low: 85, high: 95 },
      },
    ],
  },
  {
    steps: [
      { type: "warmup", duration: minutes(15), power: { kind: "percent_ftp", low: 50, high: 65 } },
      {
        type: "set",
        repeat: 3,
        interval: {
          type: "interval",
          duration: minutes(15),
          power: { kind: "percent_ftp", low: 88, high: 94 },
          cadence: { low: 85, high: 95 },
          label: "Sweet spot",
        },
        recovery: {
          type: "recovery",
          duration: minutes(4),
          power: { kind: "percent_ftp", value: 50 },
        },
      },
      { type: "cooldown", duration: minutes(10), power: { kind: "percent_ftp", value: 50 } },
    ],
  },
  {
    steps: [
      { type: "warmup", duration: minutes(5), power: { kind: "percent_ftp", low: 45, high: 65 } },
      {
        type: "set",
        repeat: 2,
        interval: {
          type: "interval",
          duration: minutes(2),
          power: { kind: "percent_ftp", value: 75 },
        },
        recovery: {
          type: "recovery",
          duration: minutes(1),
          power: { kind: "percent_ftp", value: 50 },
        },
      },
      { type: "steady", duration: minutes(4), power: { kind: "percent_ftp", value: 45 } },
    ],
  },
  {
    steps: [
      { type: "steady", duration: minutes(5), power: { kind: "percent_ftp", value: 65 } },
      {
        type: "set",
        repeat: 2,
        interval: {
          type: "interval",
          duration: minutes(2),
          power: { kind: "percent_ftp", value: 75 },
        },
        recovery: {
          type: "recovery",
          duration: minutes(1),
          power: { kind: "percent_ftp", value: 50 },
        },
      },
      {
        type: "set",
        repeat: 3,
        interval: {
          type: "interval",
          duration: minutes(1),
          power: { kind: "percent_ftp", value: 80 },
        },
        recovery: {
          type: "recovery",
          duration: minutes(1),
          power: { kind: "percent_ftp", value: 50 },
        },
      },
    ],
  },
  {
    steps: [
      { type: "ramp", duration: minutes(10), power: { kind: "percent_ftp", low: 50, high: 80 } },
    ],
  },
  { steps: [{ type: "steady", duration: minutes(60), power: { kind: "zone", value: 2 } }] },
  {
    steps: [
      { type: "steady", duration: minutes(30), power: { kind: "watts", low: 150, high: 180 } },
    ],
  },
  {
    steps: [
      { type: "interval", duration: seconds(30), power: { kind: "percent_ftp", value: 150 } },
    ],
  },
  {
    steps: [
      { type: "interval", duration: seconds(90), power: { kind: "percent_ftp", value: 120 } },
    ],
  },
  { steps: [{ type: "freeride", duration: minutes(60), label: "Keep it easy" }] },
  {
    steps: [
      { type: "warmup", duration: minutes(5), power: { kind: "percent_ftp", value: 50 } },
      { type: "warmup", duration: minutes(5), power: { kind: "percent_ftp", value: 60 } },
    ],
  },
  { steps: [{ type: "ramp", duration: minutes(10), power: { kind: "zone", low: 1, high: 2 } }] },
  { steps: [{ type: "ramp", duration: minutes(1), power: { kind: "zone", low: 6, high: 7 } }] },
  { steps: [{ type: "ramp", duration: minutes(5), power: { kind: "zone", low: 2, high: 2 } }] },
  { steps: [{ type: "steady", duration: minutes(30), power: { kind: "zone", low: 2, high: 3 } }] },
  {
    steps: [
      { type: "steady", duration: seconds(90), power: { kind: "percent_ftp", value: 70 } },
      { type: "steady", duration: minutes(2), power: { kind: "percent_ftp", value: 70 } },
    ],
  },
];

function lcg(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const STEP_SECONDS = [5, 30, 45, 59, 60, 61, 90, 125, 300, 330, 600, 3_599, 3_600, 5_400];
const SET_STEP_SECONDS = [5, 30, 45, 59, 60, 61, 90, 125, 300, 330, 600];
const LABELS = ["Sweet spot", "Easy spin", "Stay seated", "Hold steady", "Big gear finish"];
const TYPES = ["warmup", "steady", "interval", "rest", "recovery", "cooldown", "freeride"] as const;

function generatedStep(random: () => number, durations: readonly number[]): SimpleStep {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const whole = pick(durations);
  const duration = whole % 60 === 0 && random() < 0.5 ? minutes(whole / 60) : seconds(whole);
  const low = 40 + Math.floor(random() * 80);
  const high = low + Math.floor(random() * 30);
  const zoneLow = 1 + Math.floor(random() * 7);
  const zoneHigh = zoneLow + Math.floor(random() * (8 - zoneLow));
  const watts = 100 + Math.floor(random() * 300);
  const ramps = [
    { kind: "percent_ftp" as const, low, high },
    { kind: "watts" as const, low: watts, high: watts + 25 },
    { kind: "zone" as const, low: zoneLow, high: zoneHigh },
  ];
  const powers = [
    undefined,
    { kind: "percent_ftp" as const, value: low },
    { kind: "percent_ftp" as const, value: low + 0.5 },
    { kind: "percent_ftp" as const, low, high },
    { kind: "watts" as const, value: watts },
    { kind: "watts" as const, low: watts, high: watts + 20 },
    { kind: "zone" as const, value: zoneLow },
    { kind: "zone" as const, low: zoneLow, high: zoneHigh },
  ];
  const cadences = [undefined, { target: 90 }, { low: 80, high: 100 }];
  const ramp = random() < 0.2;
  const power = ramp ? pick(ramps) : pick(powers);
  const cadence = pick(cadences);
  const label = random() < 0.3 ? pick(LABELS) : undefined;
  return {
    type: ramp ? "ramp" : pick(TYPES),
    duration,
    ...(power === undefined ? {} : { power }),
    ...(cadence === undefined ? {} : { cadence }),
    ...(label === undefined ? {} : { label }),
  };
}

function generatedWorkout(seed: number): IntervalsWorkoutSteps {
  const random = lcg(seed);
  const count = 1 + Math.floor(random() * 8);
  const steps: Step[] = Array.from({ length: count }, () =>
    random() < 0.25
      ? {
          type: "set" as const,
          repeat: 1 + Math.floor(random() * 20),
          interval: generatedStep(random, SET_STEP_SECONDS),
          recovery: generatedStep(random, SET_STEP_SECONDS),
        }
      : generatedStep(random, STEP_SECONDS),
  );
  return { steps };
}

const generated = Array.from({ length: 400 }, (_, index) => generatedWorkout(index + 1));

describe("Intervals.icu DSL round trip", () => {
  it.each([...fixtures, ...generated].map((workout, index) => [index, workout] as const))(
    "re-serializes workout %i to the same description and moving time",
    (_, workout) => {
      const original = serializeIntervalsWorkoutSteps(workout);

      const reparsed = serializeIntervalsWorkoutSteps(
        intervalsTextToWorkoutSteps(original.description),
      );

      expect(reparsed).toEqual(original);
      expect(
        workoutSeconds(intervalsTextToExecutableWorkout(original.description, "Round trip")),
      ).toBe(original.movingTime);
    },
  );

  it("covers sets, ramps, zones, watts, cadence, labels and powerless steps", () => {
    const text = generated.map((workout) => serializeIntervalsWorkoutSteps(workout).description);
    for (const fragment of [
      /\dx$/mu,
      / ramp /u,
      / Z\d-Z\d/u,
      /\dw/u,
      /rpm/u,
      /Big gear/u,
      /^- \d+m?\d*s?$/mu,
    ]) {
      expect(
        text.some((description) => fragment.test(description)),
        String(fragment),
      ).toBe(true);
    }
  });
});

describe("Plan text and Plan content agree", () => {
  it("runs the Intervals text of every generated Plan workout the same as its content", () => {
    let compared = 0;
    for (const kind of ["hard", "endurance", "long", "easy", "ftp-test"] as const) {
      for (let total = 30; total <= 240; total += 15) {
        const content = workoutContent(kind, total);
        const text = content === undefined ? null : intervalsStepsText(content);
        if (content === undefined || text === null) continue;
        const fromText = intervalsTextToExecutableWorkout(text, kind);
        const fromContent = planWorkoutContentToExecutable(content, kind);
        const shape = (step: (typeof fromText.steps)[number]) => [
          step.seconds,
          step.target,
          step.repeat,
        ];
        expect(fromText.steps.map(shape), `${kind} ${total}m`).toEqual(
          fromContent.steps.map(shape),
        );
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(20);
  });
});
