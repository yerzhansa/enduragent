import { describe, expect, it } from "vitest";
import {
  DEFAULT_BENCH_SCENARIO,
  runBench,
  type BenchRun,
  type BenchScenario,
  type RiderScript,
} from "../../src/trainer/bench.js";
import {
  MAX_OFFSET_SLEW_W_PER_S,
  OFFSET_DEADBAND_W,
  PM_DROPOUT_CONFIRM_S,
  PM_RECONNECT_PACKETS,
  STEP_SETTLE_S,
} from "../../src/trainer/power-match.js";
import { FINISH_AS_Z2_FTP_FRACTION, GRADE_STEP_PERCENT } from "../../src/trainer/runner.js";
import {
  commandTrainerSession,
  createTrainerSession,
  InvalidTrainerSessionConfigError,
  isTrainerSessionCommandAvailable,
  PAUSED_ERG_W,
  tickTrainerSession,
  type TrainerCommand,
  type TrainerSensors,
  type TrainerSessionConfig,
  type TrainerSessionEvent,
  type TrainerSessionState,
} from "../../src/trainer/session.js";
import {
  POST_RAMP_FREEZE_S,
  RAMP_BACK_S,
  RELIEF_MAX_W,
  RELIEF_TARGET_FRACTION,
  SPIN_UP_S,
} from "../../src/trainer/soft-catch.js";
import {
  HARD_INTENSITY_FTP_FRACTION,
  type ExecutableStep,
  type ExecutableWorkout,
  type StepIntent,
  type StepTarget,
} from "../../src/trainer/workout.js";

const FTP = 250;
const WORK_W = 300;
const BIAS_W = 15;
const CONVERGE_S = 30;
const HARD_CUES: readonly TrainerSessionEvent["kind"][] = [
  "promote",
  "heads_up",
  "countdown_emphasis",
  "countdown",
  "hard_start",
  "chunk_boundary",
];

const CONFIG: TrainerSessionConfig = {
  runner: { ftpWatts: FTP },
  riderKg: 75,
  trainerRange: { minW: 0, maxW: 2000 },
  trainerErg: true,
  powerMeter: "external",
};

function steady(fraction: number): StepTarget {
  return { kind: "steady", unit: "ftp_fraction", low: fraction, high: fraction };
}

function ramp(from: number, to: number): StepTarget {
  return { kind: "ramp", unit: "ftp_fraction", from, to };
}

function step(seconds: number, target: StepTarget, intent: StepIntent = "steady"): ExecutableStep {
  return { seconds, intent, target, cadenceRpm: null, label: null, cues: [], repeat: null };
}

function workout(...steps: ExecutableStep[]): ExecutableWorkout {
  return { title: "Session", steps };
}

const VO2 = workout(
  step(600, ramp(0.5, 0.75), "warmup"),
  ...[1, 2, 3, 4, 5].flatMap((rep) => [
    step(180, steady(1.2), "work"),
    ...(rep < 5 ? [step(180, steady(0.5), "recovery")] : []),
  ]),
  step(600, ramp(0.6, 0.4), "cooldown"),
);
const VO2_WORK_STEPS = [1, 3, 5, 7, 9];

const SUSTAINED = workout(
  step(300, steady(0.5), "warmup"),
  step(600, steady(1.2), "work"),
  step(300, steady(0.5), "cooldown"),
);
const SUSTAINED_WORK_START = 300;
const SUSTAINED_WORK_END = 900;

const OVER_UNDER = workout(
  step(300, steady(0.5), "warmup"),
  step(120, steady(1), "work"),
  step(120, steady(1.15), "work"),
  step(300, steady(0.5), "cooldown"),
);
const OVER_START = 420;
const UNDER_W = 250;
const OVER_W = 288;

function scenario(overrides: Partial<BenchScenario> = {}): BenchScenario {
  return { ...DEFAULT_BENCH_SCENARIO, trainerBiasW: BIAS_W, ...overrides };
}

function riderWindow(fromSecond: number, toSecond: number, inside: RiderScript): RiderScript {
  return (second) =>
    second >= fromSecond && second < toSecond
      ? inside(second)
      : DEFAULT_BENCH_SCENARIO.rider(second);
}

function ergW(command: TrainerCommand): number {
  if (command.kind !== "erg") throw new Error(`expected an ERG command, got ${command.kind}`);
  return command.watts;
}

function applied(run: BenchRun, second: number): TrainerCommand {
  const entry = run.timeline[second];
  if (entry === undefined) throw new Error(`no bench second ${second}`);
  return entry.appliedCommand;
}

function appliedErg(run: BenchRun, fromSecond: number, toSecond: number): number[] {
  return Array.from({ length: toSecond - fromSecond }, (_, offset) =>
    ergW(applied(run, fromSecond + offset)),
  );
}

function eventSeconds(run: BenchRun, kind: TrainerSessionEvent["kind"]): number[] {
  return run.timeline
    .filter((entry) => entry.events.some((event) => event.kind === kind))
    .map((entry) => entry.second);
}

function onlySecond(run: BenchRun, kind: TrainerSessionEvent["kind"]): number {
  const seconds = eventSeconds(run, kind);
  const [second] = seconds;
  if (seconds.length !== 1 || second === undefined) {
    throw new Error(`expected one ${kind}, got ${seconds.length}`);
  }
  return second;
}

function directionChanges(values: readonly number[]): number {
  const moves = values
    .slice(1)
    .map((value, index) => Math.sign(value - (values[index] ?? value)))
    .filter((move) => move !== 0);
  return moves.slice(1).filter((move, index) => move !== moves[index]).length;
}

function powerErrorsW(run: BenchRun, fromElapsed: number, toElapsed: number): number[] {
  return run.records
    .filter((record) => record.elapsedSeconds > fromElapsed && record.elapsedSeconds <= toElapsed)
    .map((record) => Math.abs((record.displayPowerW ?? 0) - (record.targetW ?? 0)));
}

function meanTruePowerW(run: BenchRun): number {
  return run.timeline.reduce((sum, entry) => sum + entry.truePowerW, 0) / run.timeline.length;
}

const RIDING: TrainerSensors = { trainerW: 200, pmW: 200, cadenceRpm: 90, heartRateBpm: 120 };

function started(workoutToRide: ExecutableWorkout, config = CONFIG): TrainerSessionState {
  return commandTrainerSession(createTrainerSession(workoutToRide, config), "start").state;
}

describe("PowerMatch through the session", () => {
  it("holds the power meter within the deadband of every VO2 target once it learns a 15 W trainer bias", () => {
    const run = runBench(VO2, CONFIG, scenario());

    expect(run.finished).toBe(true);
    for (const stepIndex of VO2_WORK_STEPS) {
      const rep = run.records.filter((record) => record.stepIndex === stepIndex);
      const commands = rep.map((record) => record.commandedW ?? 0);
      const tail = new Set(commands.slice(-60));

      expect(rep).toHaveLength(180);
      expect(rep.every((record) => record.powerSource === "pm" && record.targetW === WORK_W)).toBe(
        true,
      );
      expect(
        Math.max(
          ...rep.slice(CONVERGE_S).map((record) => Math.abs((record.displayPowerW ?? 0) - WORK_W)),
        ),
      ).toBeLessThanOrEqual(OFFSET_DEADBAND_W);
      expect(tail.size).toBe(1);
      expect(Math.abs([...tail][0] - WORK_W - BIAS_W)).toBeLessThanOrEqual(OFFSET_DEADBAND_W);
      expect(directionChanges(commands)).toBeLessThanOrEqual(1);
    }
  });

  it("keeps a slow trainer within twice the deadband of each VO2 target while it learns the bias", () => {
    for (const trainerLagS of [2, 3]) {
      const run = runBench(VO2, CONFIG, scenario({ trainerLagS }));
      const overshootsW = run.records
        .filter((record) => VO2_WORK_STEPS.includes(record.stepIndex))
        .map((record) => (record.displayPowerW ?? 0) - WORK_W);

      expect(Math.max(...overshootsW)).toBeLessThanOrEqual(2 * OFFSET_DEADBAND_W);
    }
  });

  it("does not learn a torque-limited rider's shortfall as trainer bias", () => {
    const grinding = riderWindow(OVER_START - 15, OVER_START + 10, (second) => ({
      cadenceRpm: [55, 45, 40, 40][second - (OVER_START - 15)] ?? 50,
      pushW: null,
    }));
    const run = runBench(
      OVER_UNDER,
      CONFIG,
      scenario({ trainerBiasW: 0, riderMaxTorqueNm: 50, rider: grinding }),
    );

    expect(eventSeconds(run, "erg_paused")).toEqual([]);
    expect(Math.max(...appliedErg(run, OVER_START - 15, OVER_START))).toBeLessThanOrEqual(
      UNDER_W + OFFSET_DEADBAND_W,
    );
    expect(Math.max(...appliedErg(run, OVER_START, OVER_START + 10))).toBeLessThanOrEqual(
      OVER_W + OFFSET_DEADBAND_W,
    );
  });

  it("re-plans the ERG target the tick after a bias change", () => {
    const run = runBench(SUSTAINED, CONFIG, scenario(), [{ atSecond: 600, command: "bias_down" }]);
    const learnedW = ergW(applied(run, 599)) - WORK_W;

    expect(ergW(applied(run, 601))).toBe(Math.round(WORK_W * 0.95) + learnedW);
  });
});

describe("Soft-Catch through the session", () => {
  const collapseRpm = [60, 50, 45, 40, 40, 40, 40, 40, 40];
  const collapseAt = 500;
  const spinUpAt = collapseAt + collapseRpm.length;
  const rider: RiderScript = (second) => {
    if (second >= collapseAt && second < spinUpAt) {
      return { cadenceRpm: collapseRpm[second - collapseAt] ?? 0, pushW: null };
    }
    if (second >= spinUpAt && second < spinUpAt + 11) return { cadenceRpm: 75, pushW: null };
    return DEFAULT_BENCH_SCENARIO.rider(second);
  };

  it("relieves an ERG spiral mid-interval, ramps back, and keeps PowerMatch frozen until recovery", () => {
    const run = runBench(SUSTAINED, CONFIG, scenario({ riderMaxTorqueNm: 50, rider }));
    const beforeW = ergW(applied(run, collapseAt));
    const paused = onlySecond(run, "erg_paused");
    const resumed = onlySecond(run, "erg_resumed");
    const reliefW = Math.min(Math.round(RELIEF_TARGET_FRACTION * WORK_W), RELIEF_MAX_W);
    const rampW = appliedErg(run, resumed + 1, resumed + 1 + RAMP_BACK_S);

    expect(paused).toBeGreaterThan(collapseAt);
    expect(paused).toBeLessThan(spinUpAt);
    expect(new Set(appliedErg(run, paused + 1, resumed + 1))).toEqual(new Set([reliefW]));
    expect(rampW.every((w, index) => w > (rampW[index - 1] ?? reliefW))).toBe(true);
    expect(rampW.at(-1)).toBe(beforeW);
    expect(
      new Set(appliedErg(run, resumed + RAMP_BACK_S, resumed + RAMP_BACK_S + POST_RAMP_FREEZE_S)),
    ).toEqual(new Set([beforeW]));
    expect(
      Math.max(...powerErrorsW(run, resumed + RAMP_BACK_S + CONVERGE_S, SUSTAINED_WORK_END)),
    ).toBeLessThanOrEqual(OFFSET_DEADBAND_W);
    expect(eventSeconds(run, "pm_lost")).toEqual([]);
  });

  it("stamps control events with the ride time they happened at", () => {
    const run = runBench(SUSTAINED, CONFIG, scenario({ riderMaxTorqueNm: 50, rider }));
    const paused = onlySecond(run, "erg_paused");

    expect(run.events.find((event) => event.kind === "erg_paused")?.atSeconds).toBe(paused + 1);
  });

  it("keeps relief in place when the rider presses -5% mid-spiral", () => {
    const stalled: RiderScript = (second) =>
      second >= collapseAt && second < spinUpAt + 30
        ? { cadenceRpm: collapseRpm[second - collapseAt] ?? 40, pushW: null }
        : DEFAULT_BENCH_SCENARIO.rider(second);
    const baseline = runBench(
      SUSTAINED,
      CONFIG,
      scenario({ riderMaxTorqueNm: 50, rider: stalled }),
    );
    const paused = onlySecond(baseline, "erg_paused");
    const run = runBench(SUSTAINED, CONFIG, scenario({ riderMaxTorqueNm: 50, rider: stalled }), [
      { atSecond: paused + 2, command: "bias_down" },
    ]);
    const reliefW = Math.min(Math.round(RELIEF_TARGET_FRACTION * WORK_W), RELIEF_MAX_W);

    expect(onlySecond(run, "erg_paused")).toBe(paused);
    expect(new Set(appliedErg(run, paused + 1, spinUpAt + 30))).toEqual(new Set([reliefW]));
  });

  it("keeps relief through a ride pause until the rider spins up after resuming", () => {
    const collapsed = riderWindow(collapseAt, collapseAt + 60, (second) => ({
      cadenceRpm: collapseRpm[second - collapseAt] ?? 40,
      pushW: null,
    }));
    const baseline = runBench(
      SUSTAINED,
      CONFIG,
      scenario({ riderMaxTorqueNm: 50, rider: collapsed }),
    );
    const paused = onlySecond(baseline, "erg_paused");
    const resumeAt = paused + 12;
    const spinsAt = resumeAt + 4;
    const rider = riderWindow(collapseAt, spinsAt, (second) => ({
      cadenceRpm: collapseRpm[second - collapseAt] ?? 40,
      pushW: null,
    }));
    const run = runBench(SUSTAINED, CONFIG, scenario({ riderMaxTorqueNm: 50, rider }), [
      { atSecond: paused + 2, command: "pause" },
      { atSecond: resumeAt, command: "resume" },
    ]);
    const reliefW = Math.min(Math.round(RELIEF_TARGET_FRACTION * WORK_W), RELIEF_MAX_W);
    const resumed = onlySecond(run, "erg_resumed");

    expect(onlySecond(run, "erg_paused")).toBe(paused);
    expect(resumed).toBe(spinsAt + SPIN_UP_S - 1);
    expect(new Set(appliedErg(run, resumeAt + 1, resumed + 1))).toEqual(new Set([reliefW]));
  });
});

describe("Soft-Catch across a step boundary", () => {
  const spinUpAt = OVER_START + 12;
  const struggling = riderWindow(OVER_START - 10, spinUpAt, (second) => ({
    cadenceRpm: second < OVER_START - 2 ? 40 : 60,
    pushW: null,
  }));
  const reliefW = Math.min(Math.round(RELIEF_TARGET_FRACTION * OVER_W), RELIEF_MAX_W);

  function expectReliefUntilSpinUp(run: BenchRun, boundary: number): void {
    const paused = onlySecond(run, "erg_paused");
    const resumed = onlySecond(run, "erg_resumed");
    const learnedW = ergW(applied(run, OVER_START - 11)) - UNDER_W;
    const rampW = appliedErg(run, resumed + 1, resumed + 1 + RAMP_BACK_S);

    expect(paused).toBeLessThan(boundary);
    expect(resumed).toBe(spinUpAt + SPIN_UP_S - 1);
    expect(new Set(appliedErg(run, paused + 1, resumed + 1))).toEqual(new Set([reliefW]));
    expect(rampW.every((w, index) => w > (rampW[index - 1] ?? reliefW))).toBe(true);
    expect(rampW.at(-1)).toBe(OVER_W + learnedW);
  }

  it("holds relief across a hard-to-hard boundary until the rider spins up, then ramps back over 6 s", () => {
    const run = runBench(OVER_UNDER, CONFIG, scenario({ riderMaxTorqueNm: 40, rider: struggling }));

    expectReliefUntilSpinUp(run, OVER_START);
  });

  it("holds relief when the rider skips into the next hard step", () => {
    const skipAt = OVER_START - 4;
    const run = runBench(
      OVER_UNDER,
      CONFIG,
      scenario({ riderMaxTorqueNm: 40, rider: struggling }),
      [{ atSecond: skipAt, command: "skip" }],
    );

    expect(run.timeline[skipAt]?.record?.stepIndex).toBe(2);
    expectReliefUntilSpinUp(run, skipAt);
  });
});

describe("power meter dropout through the session", () => {
  const dropFrom = 500;
  const dropTo = 530;

  it("falls back to trainer power, then blends back without any command jump over the slew limit", () => {
    const run = runBench(
      SUSTAINED,
      CONFIG,
      scenario({ pmDropouts: [{ fromSecond: dropFrom, toSecond: dropTo }] }),
    );
    const lost = onlySecond(run, "pm_lost");
    const restored = onlySecond(run, "pm_restored");
    const workCommands = appliedErg(run, SUSTAINED_WORK_START + 1, SUSTAINED_WORK_END);
    const jumps = workCommands.slice(1).map((w, index) => Math.abs(w - (workCommands[index] ?? w)));

    expect(lost).toBe(dropFrom + PM_DROPOUT_CONFIRM_S - 1);
    expect(restored).toBe(dropTo + PM_RECONNECT_PACKETS - 1);
    for (let second = lost; second < restored; second += 1) {
      const entry = run.timeline[second];
      expect(entry?.record?.powerSource).toBe("trainer");
      expect(entry?.record?.displayPowerW).toBe(entry?.sensors.trainerW);
    }
    expect(Math.max(...jumps)).toBeLessThanOrEqual(MAX_OFFSET_SLEW_W_PER_S + 1);
    expect(ergW(applied(run, restored - 1))).toBe(WORK_W);
    expect(
      Math.max(...powerErrorsW(run, restored + CONVERGE_S, SUSTAINED_WORK_END)),
    ).toBeLessThanOrEqual(OFFSET_DEADBAND_W);
  });

  it("never reports a lost power meter when none is paired, even when the bench feeds one", () => {
    const dropout = scenario({ pmDropouts: [{ fromSecond: dropFrom, toSecond: dropTo }] });
    const paired = runBench(SUSTAINED, CONFIG, dropout);
    const unpaired = runBench(SUSTAINED, { ...CONFIG, powerMeter: "none" }, dropout);

    expect(eventSeconds(paired, "pm_lost")).toHaveLength(1);
    expect(eventSeconds(unpaired, "pm_lost")).toEqual([]);
    expect(eventSeconds(unpaired, "pm_restored")).toEqual([]);
    expect(unpaired.records.every((record) => record.powerSource === "trainer")).toBe(true);
    expect(new Set(appliedErg(unpaired, 400, 900))).toEqual(new Set([WORK_W]));
    expect(unpaired.timeline[600]?.record?.displayPowerW).toBe(WORK_W);
  });
});

describe("bailout commands through the session", () => {
  it("finishes as Z2 mid-interval with no further hard cues and less work", () => {
    const commandAt = 1000;
    const baseline = runBench(VO2, CONFIG, scenario());
    const eased = runBench(VO2, CONFIG, scenario(), [
      { atSecond: commandAt, command: "finish_as_z2" },
    ]);
    const hardCuesAfter = (run: BenchRun): TrainerSessionEvent[] =>
      run.events.filter((event) => event.atSeconds >= commandAt && HARD_CUES.includes(event.kind));
    const learnedW = ergW(applied(eased, commandAt)) - WORK_W;
    const z2W = Math.round(FINISH_AS_Z2_FTP_FRACTION * FTP);

    expect(hardCuesAfter(baseline).length).toBeGreaterThan(0);
    expect(hardCuesAfter(eased)).toEqual([]);
    expect(eventSeconds(eased, "hard_work_done")).toEqual([commandAt]);
    expect(new Set(appliedErg(eased, commandAt + 1, commandAt + 1 + STEP_SETTLE_S))).toEqual(
      new Set([z2W + learnedW]),
    );
    expect(
      eased.records
        .filter((record) => record.elapsedSeconds > commandAt + 1)
        .every((record) => (record.targetW ?? 0) < HARD_INTENSITY_FTP_FRACTION * FTP),
    ).toBe(true);
    expect(eased.records).toHaveLength(baseline.records.length);
    expect(meanTruePowerW(eased)).toBeLessThan(meanTruePowerW(baseline) - 20);
  });

  it("releases the trainer to 0 W while paused and resumes on the learned offset", () => {
    const pauseAt = 500;
    const resumeAt = 560;
    const run = runBench(
      SUSTAINED,
      CONFIG,
      scenario({
        rider: riderWindow(pauseAt + 1, resumeAt - 5, () => ({ cadenceRpm: 0, pushW: null })),
      }),
      [
        { atSecond: pauseAt, command: "pause" },
        { atSecond: resumeAt, command: "resume" },
      ],
    );
    const learnedW = ergW(applied(run, pauseAt)) - WORK_W;

    expect(new Set(appliedErg(run, pauseAt + 1, resumeAt + 1))).toEqual(new Set([PAUSED_ERG_W]));
    expect(run.timeline.slice(pauseAt, resumeAt).every((entry) => entry.record === null)).toBe(
      true,
    );
    expect(run.records.map((record) => record.elapsedSeconds)).toEqual(
      Array.from({ length: 1200 }, (_, index) => index + 1),
    );
    expect(eventSeconds(run, "erg_paused")).toEqual([]);
    expect(Math.abs(learnedW - BIAS_W)).toBeLessThanOrEqual(OFFSET_DEADBAND_W);
    expect(ergW(applied(run, resumeAt + 1))).toBe(WORK_W + learnedW);
  });

  it("drives a trainer without ERG in resistance only and refuses to toggle it into ERG", () => {
    const noErg = { ...CONFIG, trainerErg: false };
    const run = runBench(SUSTAINED, noErg, scenario(), [
      { atSecond: 100, command: "toggle_mode" },
      { atSecond: 400, command: "bias_up" },
      { atSecond: 600, command: "pause" },
      { atSecond: 610, command: "resume" },
    ]);
    const kinds = new Set(run.timeline.slice(1).map((entry) => entry.appliedCommand.kind));

    expect(kinds).toEqual(new Set(["resistance"]));
    expect(applied(run, 300)).toEqual({ kind: "resistance", percent: 30 });
    expect(applied(run, 500)).toEqual({ kind: "resistance", percent: 35 });
    expect(applied(run, 605)).toEqual({ kind: "resistance", percent: 0 });
    expect(eventSeconds(run, "erg_paused")).toEqual([]);
    expect(isTrainerSessionCommandAvailable(started(SUSTAINED, noErg), "toggle_mode")).toBe(false);
    expect(isTrainerSessionCommandAvailable(started(SUSTAINED), "toggle_mode")).toBe(true);
  });

  it("drives free-ride steps by grade and nudges the grade with bias", () => {
    const climb = workout(step(120, { kind: "free_ride", slopePercent: 4 }));
    const run = runBench(climb, CONFIG, scenario(), [{ atSecond: 60, command: "bias_up" }]);

    expect(applied(run, 30)).toEqual({ kind: "slope", gradePercent: 4 });
    expect(applied(run, 90)).toEqual({ kind: "slope", gradePercent: 4 + GRADE_STEP_PERCENT });
  });

  it("stops commanding the trainer once the workout finishes", () => {
    const run = runBench(SUSTAINED, CONFIG, scenario());

    expect(eventSeconds(run, "workout_finished")).toEqual([1199]);
    expect(run.state.trainerCommand).toEqual({ kind: "none" });
  });
});

describe("session ticks", () => {
  it("records each ridden second with the target and command that were in force during it", () => {
    const first = tickTrainerSession(started(SUSTAINED), RIDING);
    const second = tickTrainerSession(first.state, RIDING);

    expect(first.record).toMatchObject({
      elapsedSeconds: 1,
      stepIndex: 0,
      targetW: 125,
      commandedW: null,
      displayPowerW: 200,
      powerSource: "pm",
      cadenceRpm: 90,
      heartRateBpm: 120,
    });
    expect(first.trainerCommand).toEqual({ kind: "erg", watts: 125 });
    expect(second.record?.commandedW).toBe(125);
    expect(second.record?.distanceM).toBeGreaterThan(first.record?.distanceM ?? 0);
  });

  it("labels the last second of a step with that step and the next second with the new step", () => {
    const run = runBench(SUSTAINED, CONFIG, scenario());
    const [last, next] = run.records.slice(SUSTAINED_WORK_START - 1, SUSTAINED_WORK_START + 1);

    expect(last).toMatchObject({ elapsedSeconds: 300, stepIndex: 0, targetW: 125 });
    expect(next).toMatchObject({ elapsedSeconds: 301, stepIndex: 1, targetW: WORK_W });
  });

  it("climbs slower on a free-ride grade than on the flat at the same power", () => {
    const rideFor = (state: TrainerSessionState): number => {
      let current = state;
      let speedMps = 0;
      for (let second = 0; second < 60; second += 1) {
        const tick = tickTrainerSession(current, RIDING);
        current = tick.state;
        speedMps = tick.speedMps;
      }
      return speedMps;
    };
    const flat = rideFor(started(workout(step(120, steady(0.8)))));
    const uphill = rideFor(started(workout(step(120, { kind: "free_ride", slopePercent: 6 }))));

    expect(uphill).toBeLessThan(flat - 2);
  });

  it("sends nothing and records nothing before the rider starts", () => {
    const tick = tickTrainerSession(createTrainerSession(SUSTAINED, CONFIG), RIDING);

    expect(tick.trainerCommand).toEqual({ kind: "none" });
    expect(tick.record).toBeNull();
    expect(tick.view.elapsedSeconds).toBe(0);
  });

  it("rejects a session config without a positive rider weight or a valid trainer range", () => {
    expect(() => createTrainerSession(SUSTAINED, { ...CONFIG, riderKg: 0 })).toThrow(
      InvalidTrainerSessionConfigError,
    );
    expect(() =>
      createTrainerSession(SUSTAINED, { ...CONFIG, trainerRange: { minW: 300, maxW: 100 } }),
    ).toThrow(InvalidTrainerSessionConfigError);
  });

  it("runs a one-hour workout headlessly in well under a second", () => {
    const hour = workout(
      step(600, ramp(0.5, 0.75), "warmup"),
      ...[1, 2].flatMap(() => [
        step(1200, steady(0.95), "work"),
        step(300, steady(0.55), "recovery"),
      ]),
    );
    const startedAt = performance.now();
    const run = runBench(hour, CONFIG, scenario());
    const elapsedMs = performance.now() - startedAt;

    expect(run.records).toHaveLength(3600);
    expect(elapsedMs).toBeLessThan(250);
  });
});
