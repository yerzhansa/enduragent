import { describe, expect, it } from "vitest";
import {
  applyRunnerCommand,
  createRunner,
  InvalidRunnerConfigError,
  isRunnerCommandAvailable,
  runnerView,
  tickRunner,
  type RunnerCommand,
  type RunnerConfig,
  type RunnerEvent,
  type RunnerState,
  type RunnerTransition,
} from "../../src/trainer/runner.js";
import {
  InvalidExecutableWorkoutError,
  type ExecutableStep,
  type ExecutableWorkout,
  type StepIntent,
  type StepTarget,
  type WorkoutCue,
} from "../../src/trainer/workout.js";

const FTP = 250;

function steady(fraction: number): StepTarget {
  return { kind: "steady", unit: "ftp_fraction", low: fraction, high: fraction };
}

function step(
  seconds: number,
  target: StepTarget,
  intent: StepIntent = "steady",
  extra: { readonly cues?: readonly WorkoutCue[]; readonly rep?: number } = {},
): ExecutableStep {
  return {
    seconds,
    intent,
    target,
    cadenceRpm: null,
    label: null,
    cues: extra.cues ?? [],
    repeat: extra.rep === undefined ? null : { group: 1, rep: extra.rep, reps: 5 },
  };
}

function workout(...steps: ExecutableStep[]): ExecutableWorkout {
  return { title: "Test", steps };
}

const VO2 = workout(
  step(600, { kind: "ramp", unit: "ftp_fraction", from: 0.5, to: 0.75 }, "warmup", {
    cues: [{ offsetSeconds: 60, text: "Settle in" }],
  }),
  ...[1, 2, 3, 4, 5].flatMap((rep) => [
    step(180, steady(1.2), "work", { rep }),
    ...(rep < 5 ? [step(180, steady(0.5), "recovery", { rep })] : []),
  ]),
  step(600, { kind: "ramp", unit: "ftp_fraction", from: 0.6, to: 0.4 }, "cooldown"),
);

function format(event: RunnerEvent): string {
  switch (event.kind) {
    case "step_started":
    case "relief":
      return `${event.atSeconds} ${event.kind} ${event.stepIndex}`;
    case "promote":
    case "heads_up":
    case "countdown_emphasis":
    case "countdown":
    case "hard_start":
      return `${event.atSeconds} ${event.kind} ${event.stepIndex} T-${event.secondsToHard}`;
    case "chunk_boundary":
      return `${event.atSeconds} chunk_boundary ${event.stepIndex} ${event.chunk}/${event.chunks}`;
    case "text_cue":
      return `${event.atSeconds} text_cue ${event.stepIndex} ${event.text}`;
    case "hard_work_done":
    case "workout_finished":
      return `${event.atSeconds} ${event.kind}`;
  }
}

interface Ride {
  readonly state: RunnerState;
  readonly timeline: readonly string[];
  readonly ticks: number;
}

type Script = Partial<Record<number, readonly RunnerCommand[]>>;

function ride(initial: RunnerState, script: Script = {}, tickLimit = 100_000): Ride {
  let state = initial;
  let ticks = 0;
  const timeline: string[] = [];
  const record = (transition: RunnerTransition) => {
    state = transition.state;
    timeline.push(...transition.events.map(format));
  };
  if (state.status === "ready") record(applyRunnerCommand(state, "start"));
  while (state.status !== "finished" && ticks < tickLimit) {
    for (const command of script[ticks] ?? []) record(applyRunnerCommand(state, command));
    record(tickRunner(state));
    ticks += 1;
  }
  return { state, timeline, ticks };
}

function started(plan: ExecutableWorkout, config: Partial<RunnerConfig> = {}): RunnerState {
  return applyRunnerCommand(createRunner(plan, { ftpWatts: FTP, ...config }), "start").state;
}

function rideTo(state: RunnerState, elapsedSeconds: number): Ride {
  return ride(state, {}, elapsedSeconds - runnerView(state).elapsedSeconds);
}

function command(
  state: RunnerState,
  name: RunnerCommand,
): { state: RunnerState; events: string[] } {
  const transition = applyRunnerCommand(state, name);
  return { state: transition.state, events: transition.events.map(format) };
}

function bridge(start: number, index: number): string[] {
  return [
    `${start - 20} promote ${index} T-20`,
    `${start - 15} heads_up ${index} T-15`,
    `${start - 10} countdown_emphasis ${index} T-10`,
    `${start - 3} countdown ${index} T-3`,
    `${start - 2} countdown ${index} T-2`,
    `${start - 1} countdown ${index} T-1`,
    `${start} step_started ${index}`,
    `${start} hard_start ${index} T-0`,
    `${start + 45} chunk_boundary ${index} 1/4`,
    `${start + 90} chunk_boundary ${index} 2/4`,
    `${start + 135} chunk_boundary ${index} 3/4`,
    `${start + 180} relief ${index}`,
  ];
}

describe("VO2 workout progression", () => {
  it("emits the exact cue timeline for warmup, 5x3m at 120%, and cooldown", () => {
    const result = ride(createRunner(VO2, { ftpWatts: FTP }));
    expect(result.timeline).toEqual([
      "0 step_started 0",
      "60 text_cue 0 Settle in",
      ...bridge(600, 1),
      "780 step_started 2",
      ...bridge(960, 3),
      "1140 step_started 4",
      ...bridge(1320, 5),
      "1500 step_started 6",
      ...bridge(1680, 7),
      "1860 step_started 8",
      ...bridge(2040, 9),
      "2220 hard_work_done",
      "2220 step_started 10",
      "2820 workout_finished",
    ]);
    expect(result.ticks).toBe(2820);
    expect(runnerView(result.state)).toMatchObject({
      status: "finished",
      elapsedSeconds: 2820,
      remainingSeconds: 0,
      workLeftSeconds: 0,
    });
  });

  it("spells out the first rep's bridge in literal seconds", () => {
    const rep1 = ride(createRunner(VO2, { ftpWatts: FTP }), {}, 781).timeline;
    expect(rep1.slice(2)).toEqual([
      "580 promote 1 T-20",
      "585 heads_up 1 T-15",
      "590 countdown_emphasis 1 T-10",
      "597 countdown 1 T-3",
      "598 countdown 1 T-2",
      "599 countdown 1 T-1",
      "600 step_started 1",
      "600 hard_start 1 T-0",
      "645 chunk_boundary 1 1/4",
      "690 chunk_boundary 1 2/4",
      "735 chunk_boundary 1 3/4",
      "780 relief 1",
      "780 step_started 2",
    ]);
  });

  it("derives the HUD view mid-rep", () => {
    const state = rideTo(started(VO2), 1700).state;
    expect(runnerView(state)).toMatchObject({
      status: "running",
      stepIndex: 7,
      stepCount: 11,
      hard: true,
      stepSeconds: 180,
      stepElapsedSeconds: 20,
      stepRemainingSeconds: 160,
      elapsedSeconds: 1700,
      remainingSeconds: 1120,
      workLeftSeconds: 340,
      repeat: { group: 1, rep: 4, reps: 5 },
      next: { stepIndex: 8, seconds: 180, intent: "recovery", hard: false, targetWatts: 125 },
      mode: "erg",
      control: { mode: "erg", watts: 300 },
      targetWatts: 300,
      plannedWatts: 300,
      biasPercent: 100,
      ergGraceActive: false,
      chunkBoundaries: [45, 90, 135],
    });
  });

  it("shows the plan before start", () => {
    expect(runnerView(createRunner(VO2, { ftpWatts: FTP }))).toMatchObject({
      status: "ready",
      stepIndex: 0,
      elapsedSeconds: 0,
      remainingSeconds: 2820,
      workLeftSeconds: 900,
      targetWatts: 125,
    });
  });

  it("finishes a one-hour workout in exactly 3600 ticks", () => {
    const hour = workout(
      step(600, steady(0.6), "warmup"),
      ...[1, 2, 3, 4].flatMap(() => [
        step(480, steady(1.05), "work"),
        step(240, steady(0.55), "recovery"),
      ]),
      step(120, steady(0.5), "cooldown"),
    );
    const result = ride(createRunner(hour, { ftpWatts: FTP }));
    expect(result.ticks).toBe(3600);
    expect(runnerView(result.state).elapsedSeconds).toBe(3600);
    expect(result.timeline.at(-1)).toBe("3600 workout_finished");
  });
});

describe("cues at the edges of the run", () => {
  it("gives a hard first step only its start cue and opens its ERG grace", () => {
    const initial = createRunner(workout(step(60, steady(1.2)), step(60, steady(0.5))), {
      ftpWatts: FTP,
    });
    const result = ride(initial);
    expect(result.timeline).toEqual([
      "0 step_started 0",
      "0 hard_start 0 T-0",
      "60 relief 0",
      "60 hard_work_done",
      "60 step_started 1",
      "120 workout_finished",
    ]);
    expect(runnerView(command(initial, "start").state).ergGraceActive).toBe(true);
  });

  it("drops bridge cues that fall before the run start", () => {
    const plan = workout(step(12, steady(0.5)), step(60, steady(1.1)), step(30, steady(0.5)));
    expect(ride(createRunner(plan, { ftpWatts: FTP })).timeline).toEqual([
      "0 step_started 0",
      "2 countdown_emphasis 1 T-10",
      "9 countdown 1 T-3",
      "10 countdown 1 T-2",
      "11 countdown 1 T-1",
      "12 step_started 1",
      "12 hard_start 1 T-0",
      "72 relief 1",
      "72 hard_work_done",
      "72 step_started 2",
      "102 workout_finished",
    ]);
  });

  it("treats contiguous hard steps as one block for start and relief cues", () => {
    const plan = workout(
      step(60, steady(0.5)),
      step(120, steady(0.95)),
      step(60, steady(1.05)),
      step(120, steady(0.95)),
      step(60, steady(0.5)),
    );
    const result = ride(createRunner(plan, { ftpWatts: FTP }));
    expect(result.timeline.filter((line) => !/promote|heads_up|countdown/.test(line))).toEqual([
      "0 step_started 0",
      "60 step_started 1",
      "60 hard_start 1 T-0",
      "180 step_started 2",
      "240 step_started 3",
      "360 relief 3",
      "360 hard_work_done",
      "360 step_started 4",
      "420 workout_finished",
    ]);
    const surge = rideTo(started(plan), 180).state;
    expect(runnerView(surge)).toMatchObject({ stepIndex: 2, ergGraceActive: true });
    expect(runnerView(rideTo(surge, 185).state).ergGraceActive).toBe(false);
  });

  it("keeps pre-cues out of hard time when recoveries are shorter than 20 s", () => {
    const plan = workout(
      step(60, steady(0.5)),
      step(20, steady(1.7)),
      step(10, steady(0.4)),
      step(20, steady(1.7)),
      step(10, steady(0.4)),
      step(20, steady(1.7)),
      step(60, steady(0.5)),
    );
    expect(ride(createRunner(plan, { ftpWatts: FTP })).timeline).toEqual([
      "0 step_started 0",
      "40 promote 1 T-20",
      "45 heads_up 1 T-15",
      "50 countdown_emphasis 1 T-10",
      "57 countdown 1 T-3",
      "58 countdown 1 T-2",
      "59 countdown 1 T-1",
      "60 step_started 1",
      "60 hard_start 1 T-0",
      "80 relief 1",
      "80 step_started 2",
      "80 countdown_emphasis 3 T-10",
      "87 countdown 3 T-3",
      "88 countdown 3 T-2",
      "89 countdown 3 T-1",
      "90 step_started 3",
      "90 hard_start 3 T-0",
      "110 relief 3",
      "110 step_started 4",
      "110 countdown_emphasis 5 T-10",
      "117 countdown 5 T-3",
      "118 countdown 5 T-2",
      "119 countdown 5 T-1",
      "120 step_started 5",
      "120 hard_start 5 T-0",
      "140 relief 5",
      "140 hard_work_done",
      "140 step_started 6",
      "200 workout_finished",
    ]);
  });

  it("fires text cues at their offsets, including offset 0 after a skip", () => {
    const plan = workout(
      step(60, steady(0.5), "warmup", {
        cues: [
          { offsetSeconds: 0, text: "Spin easy" },
          { offsetSeconds: 30, text: "Drink" },
        ],
      }),
      step(120, steady(0.7), "steady", {
        cues: [
          { offsetSeconds: 0, text: "Settle" },
          { offsetSeconds: 90, text: "Smooth" },
        ],
      }),
    );
    expect(ride(createRunner(plan, { ftpWatts: FTP })).timeline).toEqual([
      "0 step_started 0",
      "0 text_cue 0 Spin easy",
      "30 text_cue 0 Drink",
      "60 step_started 1",
      "60 text_cue 1 Settle",
      "150 text_cue 1 Smooth",
      "180 workout_finished",
    ]);
    expect(ride(createRunner(plan, { ftpWatts: FTP }), { 10: ["skip"] }).timeline).toEqual([
      "0 step_started 0",
      "0 text_cue 0 Spin easy",
      "10 step_started 1",
      "10 text_cue 1 Settle",
      "100 text_cue 1 Smooth",
      "130 workout_finished",
    ]);
  });
});

describe("pause and resume", () => {
  it("holds the workout clock and counts paused seconds", () => {
    const paused = command(rideTo(started(VO2), 650).state, "pause");
    expect(paused.events).toEqual([]);
    const held = ride(paused.state, {}, 30);
    expect(held.timeline).toEqual([]);
    expect(runnerView(held.state)).toMatchObject({
      status: "paused",
      elapsedSeconds: 650,
      pausedSeconds: 30,
      stepElapsedSeconds: 50,
    });
    const resumed = command(held.state, "resume");
    expect(resumed.events).toEqual([]);
    const rest = ride(resumed.state);
    expect(rest.ticks).toBe(2820 - 650);
    expect(rest.timeline[0]).toBe("690 chunk_boundary 1 2/4");
    expect(runnerView(rest.state)).toMatchObject({ elapsedSeconds: 2820, pausedSeconds: 30 });
  });

  it("does not repeat a countdown when paused mid-countdown", () => {
    const result = ride(started(VO2), { 595: ["pause"], 600: ["resume"] });
    const countdown = result.timeline.filter((line) => line.includes("countdown 1 "));
    expect(countdown).toEqual([
      "597 countdown 1 T-3",
      "598 countdown 1 T-2",
      "599 countdown 1 T-1",
    ]);
    expect(result.ticks).toBe(2820 + 5);
  });
});

describe("skip", () => {
  it("skips the rest of a recovery straight into the next rep's start cue", () => {
    const at800 = rideTo(started(VO2), 800).state;
    const skipped = command(at800, "skip");
    expect(skipped.events).toEqual(["800 step_started 3", "800 hard_start 3 T-0"]);
    expect(runnerView(skipped.state)).toMatchObject({
      elapsedSeconds: 800,
      remainingSeconds: 2820 - 960,
      ergGraceActive: true,
    });
    const rest = ride(skipped.state).timeline;
    expect(rest.slice(0, 6)).toEqual([
      "845 chunk_boundary 3 1/4",
      "890 chunk_boundary 3 2/4",
      "935 chunk_boundary 3 3/4",
      "980 relief 3",
      "980 step_started 4",
      "1140 promote 5 T-20",
    ]);
  });

  it("skips the rest of a hard rep with relief and re-times the next bridge", () => {
    const skipped = command(rideTo(started(VO2), 700).state, "skip");
    expect(skipped.events).toEqual(["700 relief 1", "700 step_started 2"]);
    expect(runnerView(skipped.state).remainingSeconds).toBe(2820 - 780);
    expect(ride(skipped.state).timeline[0]).toBe("860 promote 3 T-20");
  });

  it("finishes the workout when skipping the last step", () => {
    const last = rideTo(started(VO2), 2300).state;
    expect(command(last, "skip").events).toEqual(["2300 workout_finished"]);
  });
});

describe("bias", () => {
  const inRep = (config: Partial<RunnerConfig> = {}) => rideTo(started(VO2, config), 610).state;

  it("moves the ERG target by 5% per press by default", () => {
    const down = command(inRep(), "bias_down").state;
    expect(runnerView(down)).toMatchObject({ biasPercent: 95, targetWatts: 285 });
    const downTwice = command(down, "bias_down").state;
    expect(runnerView(downTwice).targetWatts).toBe(270);
    expect(runnerView(command(inRep(), "bias_up").state).targetWatts).toBe(315);
    expect(runnerView(downTwice).next?.targetWatts).toBe(113);
  });

  it("moves the ERG target by 3% per press when configured", () => {
    const down = command(inRep({ biasStepPercent: 3 }), "bias_down").state;
    expect(runnerView(down)).toMatchObject({ biasPercent: 97, targetWatts: 291 });
    expect(runnerView(command(down, "bias_down").state).targetWatts).toBe(282);
  });

  it("stops at the configured bounds and stays on the step grid", () => {
    let state = inRep({ biasStepPercent: 3 });
    for (let press = 0; press < 16; press += 1) state = command(state, "bias_down").state;
    expect(runnerView(state).biasPercent).toBe(52);
    expect(isRunnerCommandAvailable(state, "bias_down")).toBe(false);
    expect(command(state, "bias_down").state).toBe(state);
    for (let press = 0; press < 16; press += 1) state = command(state, "bias_up").state;
    expect(runnerView(state)).toMatchObject({ biasPercent: 100, targetWatts: 300 });
    const capped = command(inRep({ maxBiasPercent: 105 }), "bias_up").state;
    expect(isRunnerCommandAvailable(capped, "bias_up")).toBe(false);
  });

  it("scales ramp targets per second", () => {
    const biased = command(started(VO2), "bias_down").state;
    expect(runnerView(rideTo(biased, 300).state).targetWatts).toBe(148);
  });
});

describe("control mode", () => {
  it("toggles ERG to resistance and steps resistance in 5% levels", () => {
    const rep = rideTo(started(VO2), 610).state;
    const resistance = command(rep, "toggle_mode").state;
    expect(runnerView(resistance)).toMatchObject({
      mode: "resistance",
      control: { mode: "resistance", levelPercent: 30 },
      targetWatts: null,
      plannedWatts: 300,
    });
    const harder = command(resistance, "bias_up").state;
    expect(runnerView(harder)).toMatchObject({
      control: { mode: "resistance", levelPercent: 35 },
      biasPercent: 100,
    });
    expect(runnerView(command(harder, "toggle_mode").state)).toMatchObject({
      mode: "erg",
      targetWatts: 300,
    });
  });

  it("runs free rides with a grade as slope and the rest without a watts target as resistance", () => {
    const plan = workout(
      step(120, { kind: "free_ride", slopePercent: 4 }),
      step(60, { kind: "free_ride", slopePercent: null }),
      step(15, { kind: "max_effort" }),
      step(60, steady(0.5)),
    );
    const hill = started(plan);
    expect(runnerView(hill)).toMatchObject({
      mode: "slope",
      control: { mode: "slope", gradePercent: 4 },
      targetWatts: null,
    });
    const easier = command(hill, "bias_down").state;
    expect(runnerView(easier).control).toEqual({ mode: "slope", gradePercent: 3.5 });
    expect(runnerView(command(hill, "toggle_mode").state).mode).toBe("resistance");
    expect(runnerView(rideTo(easier, 130).state)).toMatchObject({
      mode: "resistance",
      targetWatts: null,
    });
    expect(runnerView(rideTo(easier, 185).state)).toMatchObject({
      mode: "resistance",
      hard: true,
      targetWatts: null,
      plannedWatts: null,
    });
  });
});

describe("extend recovery", () => {
  it("adds 60 s per press up to 2 minutes on easy steps only", () => {
    const recovery = rideTo(started(VO2), 800).state;
    const once = command(recovery, "extend_recovery");
    expect(once.events).toEqual([]);
    expect(runnerView(once.state)).toMatchObject({
      stepSeconds: 240,
      stepRemainingSeconds: 220,
      extensionSeconds: 60,
      remainingSeconds: 2020 + 60,
    });
    const twice = command(once.state, "extend_recovery").state;
    expect(runnerView(twice).stepSeconds).toBe(300);
    expect(isRunnerCommandAvailable(twice, "extend_recovery")).toBe(false);
    expect(isRunnerCommandAvailable(rideTo(started(VO2), 610).state, "extend_recovery")).toBe(
      false,
    );
    const rest = ride(twice);
    expect(rest.timeline[0]).toBe("1060 promote 3 T-20");
    expect(runnerView(rest.state).elapsedSeconds).toBe(2820 + 120);
  });

  it("extends warmup and holds the ramp's end target through the extension", () => {
    const warmup = command(rideTo(started(VO2), 10).state, "extend_recovery").state;
    expect(runnerView(rideTo(warmup, 599).state).targetWatts).toBe(187);
    expect(runnerView(rideTo(warmup, 630).state)).toMatchObject({
      stepIndex: 0,
      targetWatts: 188,
    });
    expect(isRunnerCommandAvailable(rideTo(started(VO2), 2300).state, "extend_recovery")).toBe(
      true,
    );
  });

  it("does not repeat bridge cues that fired before the boundary moved", () => {
    const result = ride(started(VO2), { 948: ["extend_recovery"] }, 1100);
    expect(result.timeline.filter((line) => / 3 T-/.test(line))).toEqual([
      "940 promote 3 T-20",
      "945 heads_up 3 T-15",
      "1010 countdown_emphasis 3 T-10",
      "1017 countdown 3 T-3",
      "1018 countdown 3 T-2",
      "1019 countdown 3 T-1",
      "1020 hard_start 3 T-0",
    ]);
  });
});

describe("finish as Z2", () => {
  it("converts the rest of the current rep and every later rep to steady Z2", () => {
    const at1350 = rideTo(started(VO2), 1350).state;
    const before = runnerView(at1350);
    const finished = command(at1350, "finish_as_z2");
    expect(finished.events).toEqual(["1350 relief 5", "1350 hard_work_done"]);
    expect(runnerView(finished.state)).toMatchObject({
      stepIndex: 5,
      hard: false,
      targetWatts: 163,
      stepRemainingSeconds: before.stepRemainingSeconds,
      remainingSeconds: before.remainingSeconds,
      workLeftSeconds: 0,
      ergGraceActive: false,
      chunkBoundaries: [],
    });
    expect(isRunnerCommandAvailable(finished.state, "finish_as_z2")).toBe(false);
    const rest = ride(finished.state);
    expect(rest.timeline).toEqual([
      "1500 step_started 6",
      "1680 step_started 7",
      "1860 step_started 8",
      "2040 step_started 9",
      "2220 step_started 10",
      "2820 workout_finished",
    ]);
  });

  it("calls hard work done from a recovery and cancels a bridge already under way", () => {
    const result = ride(started(VO2), { 1302: ["finish_as_z2"] }, 1400);
    expect(result.timeline.filter((line) => Number(line.split(" ")[0]) > 1140)).toEqual([
      "1300 promote 5 T-20",
      "1302 hard_work_done",
      "1320 step_started 5",
    ]);
  });

  it("stays quiet when no hard work was ridden yet", () => {
    const result = ride(started(VO2), { 100: ["finish_as_z2"] });
    expect(result.timeline.filter((line) => /hard|relief|T-|chunk/.test(line))).toEqual([]);
    expect(result.ticks).toBe(2820);
  });
});

describe("chunk boundaries", () => {
  it("uses 2-minute chunks for hard blocks of 10 minutes or more", () => {
    const plan = workout(step(60, steady(0.5)), step(720, steady(0.95)), step(60, steady(0.5)));
    const result = ride(createRunner(plan, { ftpWatts: FTP }));
    expect(result.timeline.filter((line) => line.includes("chunk"))).toEqual([
      "180 chunk_boundary 1 1/6",
      "300 chunk_boundary 1 2/6",
      "420 chunk_boundary 1 3/6",
      "540 chunk_boundary 1 4/6",
      "660 chunk_boundary 1 5/6",
    ]);
    expect(runnerView(rideTo(started(plan), 100).state).chunkBoundaries).toEqual([
      120, 240, 360, 480, 600,
    ]);
  });

  it("uses quarters from 3 minutes up to just under 10, and nothing below or on easy steps", () => {
    const boundaries = (seconds: number, fraction: number) =>
      runnerView(started(workout(step(seconds, steady(fraction))))).chunkBoundaries;
    expect(boundaries(599, 1)).toEqual([150, 300, 449]);
    expect(boundaries(600, 1)).toEqual([120, 240, 360, 480]);
    expect(boundaries(180, 1)).toEqual([45, 90, 135]);
    expect(boundaries(179, 1)).toEqual([]);
    expect(boundaries(1200, 0.7)).toEqual([]);
  });
});

describe("command availability", () => {
  it("accepts each command only in the statuses where it applies", () => {
    const ready = createRunner(VO2, { ftpWatts: FTP });
    const availability = (state: RunnerState) =>
      (
        [
          "start",
          "pause",
          "resume",
          "skip",
          "bias_up",
          "bias_down",
          "toggle_mode",
          "extend_recovery",
          "finish_as_z2",
        ] as const
      ).filter((name) => isRunnerCommandAvailable(state, name));
    expect(availability(ready)).toEqual([
      "start",
      "bias_up",
      "bias_down",
      "toggle_mode",
      "extend_recovery",
    ]);
    const running = command(ready, "start").state;
    expect(availability(running)).toEqual([
      "pause",
      "skip",
      "bias_up",
      "bias_down",
      "toggle_mode",
      "extend_recovery",
      "finish_as_z2",
    ]);
    expect(availability(command(running, "pause").state)).toEqual([
      "resume",
      "skip",
      "bias_up",
      "bias_down",
      "toggle_mode",
      "extend_recovery",
      "finish_as_z2",
    ]);
    const done = ride(running).state;
    expect(availability(done)).toEqual([]);
    expect(tickRunner(done)).toEqual({ state: done, events: [] });
    expect(tickRunner(ready)).toEqual({ state: ready, events: [] });
  });

  it("keeps pre-start adjustments silent and still opens the first step on start", () => {
    const plan = workout(
      step(60, steady(1.2), "work", { cues: [{ offsetSeconds: 0, text: "Go" }] }),
      step(60, steady(0.5)),
    );
    let ready = createRunner(plan, { ftpWatts: FTP });
    for (const name of ["bias_down", "toggle_mode", "toggle_mode"] as const) {
      const adjusted = command(ready, name);
      expect(adjusted.events).toEqual([]);
      ready = adjusted.state;
    }
    const begun = command(ready, "start");
    expect(begun.events).toEqual(["0 step_started 0", "0 hard_start 0 T-0", "0 text_cue 0 Go"]);
    expect(runnerView(begun.state)).toMatchObject({ status: "running", targetWatts: 285 });
  });
});

describe("config validation", () => {
  it.each([
    { ftpWatts: 0 },
    { ftpWatts: Number.NaN },
    { ftpWatts: FTP, biasStepPercent: 4 },
    { ftpWatts: FTP, minBiasPercent: 101 },
    { ftpWatts: FTP, maxBiasPercent: 99 },
    { ftpWatts: FTP, maxBiasPercent: 250 },
    { ftpWatts: FTP, minBiasPercent: 50.5 },
  ])("rejects %o", (config) => {
    expect(() => createRunner(VO2, config as RunnerConfig)).toThrow(InvalidRunnerConfigError);
  });

  it("rejects an invalid workout", () => {
    expect(() => createRunner(workout(), { ftpWatts: FTP })).toThrow(InvalidExecutableWorkoutError);
  });
});
