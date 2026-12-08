import { describe, expect, it } from "vitest";
import {
  BENCH_OVERTIME_SECONDS,
  DEFAULT_BENCH_SCENARIO,
  runBench,
  type BenchRun,
  type BenchScenario,
  type RiderScript,
} from "../../src/trainer/bench.js";
import type { TrainerSessionConfig } from "../../src/trainer/session.js";
import type { ExecutableStep, ExecutableWorkout, StepTarget } from "../../src/trainer/workout.js";

const TRAINER_ONLY: TrainerSessionConfig = {
  runner: { ftpWatts: 250 },
  riderKg: 75,
  trainerRange: { minW: 0, maxW: 2000 },
  trainerErg: true,
  powerMeter: "none",
};

function watts(value: number): StepTarget {
  return { kind: "steady", unit: "watts", low: value, high: value };
}

function step(seconds: number, target: StepTarget): ExecutableStep {
  return {
    seconds,
    intent: "steady",
    target,
    cadenceRpm: null,
    label: null,
    cues: [],
    repeat: null,
  };
}

function workout(...steps: ExecutableStep[]): ExecutableWorkout {
  return { title: "Bench", steps };
}

function scenario(overrides: Partial<BenchScenario> = {}): BenchScenario {
  return { ...DEFAULT_BENCH_SCENARIO, ...overrides };
}

function riderWindow(fromSecond: number, toSecond: number, inside: RiderScript): RiderScript {
  return (second) =>
    second >= fromSecond && second < toSecond
      ? inside(second)
      : DEFAULT_BENCH_SCENARIO.rider(second);
}

function at(run: BenchRun, second: number): BenchRun["timeline"][number] {
  const entry = run.timeline[second];
  if (entry === undefined) throw new Error(`no bench second ${second}`);
  return entry;
}

const STEADY_200 = workout(step(600, watts(200)));

describe("trainer plant", () => {
  it("reaches the commanded watts with a first-order lag", () => {
    const lagS = 2;
    const run = runBench(STEADY_200, TRAINER_ONLY, scenario({ trainerLagS: lagS }));

    expect(at(run, 0).sensors.trainerW).toBe(0);
    for (const second of [1, 2, 3, 4, 6]) {
      expect(at(run, second).sensors.trainerW).toBe(
        Math.round(200 * (1 - Math.exp(-second / lagS))),
      );
    }
    expect(at(run, 30).sensors.trainerW).toBe(200);
  });

  it("holds the trainer's own reading on the command, so a trainer reading 15 W high leaves the rider 15 W short", () => {
    const run = runBench(STEADY_200, TRAINER_ONLY, scenario({ trainerBiasW: 15 }));
    const settled = at(run, 60);

    expect(settled.sensors.trainerW).toBe(200);
    expect(settled.sensors.pmW).toBe(185);
    expect(settled.truePowerW).toBeCloseTo(185, 6);
  });

  it("reads zero on every power sensor while the rider stops pedaling", () => {
    const run = runBench(
      STEADY_200,
      TRAINER_ONLY,
      scenario({
        trainerBiasW: 15,
        rider: riderWindow(100, 110, () => ({ cadenceRpm: 0, pushW: null })),
      }),
    );

    for (const second of [100, 105, 109]) {
      expect(at(run, second).sensors).toMatchObject({ trainerW: 0, pmW: 0, cadenceRpm: 0 });
    }
    expect(at(run, 140).sensors.pmW).toBe(185);
  });

  it("caps the rider's power at their maximum torque when cadence collapses", () => {
    const torqueNm = 50;
    const run = runBench(
      workout(step(600, watts(300))),
      TRAINER_ONLY,
      scenario({
        riderMaxTorqueNm: torqueNm,
        rider: riderWindow(100, 120, () => ({ cadenceRpm: 40, pushW: null })),
      }),
    );

    expect(at(run, 99).truePowerW).toBeCloseTo(300, 6);
    expect(at(run, 100).truePowerW).toBeCloseTo((torqueNm * 40 * 2 * Math.PI) / 60, 6);
    expect(at(run, 101).sensors.pmW).toBe(209);
  });

  it("lets a rider who ignores ERG deliver their own power", () => {
    const run = runBench(
      STEADY_200,
      TRAINER_ONLY,
      scenario({ rider: riderWindow(100, 130, () => ({ cadenceRpm: 95, pushW: 150 })) }),
    );

    expect(at(run, 120).sensors.pmW).toBe(150);
    expect(at(run, 120).appliedCommand).toEqual({ kind: "erg", watts: 200 });
  });

  it("silences only the power meter inside a dropout window", () => {
    const run = runBench(
      STEADY_200,
      TRAINER_ONLY,
      scenario({ pmDropouts: [{ fromSecond: 100, toSecond: 103 }] }),
    );

    expect([99, 100, 101, 102, 103].map((second) => at(run, second).sensors.pmW)).toEqual([
      200,
      null,
      null,
      null,
      200,
    ]);
    expect(at(run, 101).sensors.trainerW).toBe(200);
  });

  it("raises heart rate toward a power-driven steady state with a lag", () => {
    const heart = { restBpm: 60, bpmPerW: 0.35, lagS: 30 };
    const run = runBench(STEADY_200, TRAINER_ONLY, scenario({ heart }));
    const bpm = run.timeline.map((entry) => entry.sensors.heartRateBpm ?? 0);

    expect(bpm[0]).toBe(heart.restBpm);
    expect(bpm.slice(1).every((value, index) => value >= (bpm[index] ?? 0))).toBe(true);
    expect(bpm[30]).toBeLessThan(110);
    expect(bpm.at(-1)).toBe(heart.restBpm + heart.bpmPerW * 200);
  });

  it("loads a free ride through the grade, so a steeper climb takes more power at the same cadence", () => {
    const climb = (slopePercent: number): number =>
      at(
        runBench(workout(step(120, { kind: "free_ride", slopePercent })), TRAINER_ONLY, scenario()),
        60,
      ).truePowerW;

    expect(climb(6)).toBeGreaterThan(climb(2));
    expect(climb(2)).toBeGreaterThan(climb(-2));
  });
});

describe("bench run", () => {
  it("replays the same timeline for the same inputs", () => {
    const inputs = [
      STEADY_200,
      TRAINER_ONLY,
      scenario({ trainerBiasW: 12, pmDropouts: [{ fromSecond: 50, toSecond: 70 }] }),
      [{ atSecond: 200, command: "bias_up" as const }],
    ] as const;

    expect(runBench(...inputs)).toEqual(runBench(...inputs));
  });

  it("applies a scheduled command before the second it names", () => {
    const run = runBench(STEADY_200, TRAINER_ONLY, scenario(), [
      { atSecond: 30, command: "pause" },
      { atSecond: 40, command: "resume" },
    ]);

    expect(at(run, 29).status).toBe("running");
    expect(at(run, 30).status).toBe("paused");
    expect(at(run, 30).record).toBeNull();
    expect(at(run, 40).record?.elapsedSeconds).toBe(31);
    expect(run.records).toHaveLength(600);
    expect(run.finished).toBe(true);
  });

  it("stops at the overtime limit when the rider never resumes", () => {
    const run = runBench(STEADY_200, TRAINER_ONLY, scenario(), [
      { atSecond: 10, command: "pause" },
    ]);

    expect(run.finished).toBe(false);
    expect(run.timeline).toHaveLength(600 + BENCH_OVERTIME_SECONDS);
    expect(run.records).toHaveLength(10);
  });
});
