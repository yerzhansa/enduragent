import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  INITIAL_SOFT_CATCH_STATE,
  stepSoftCatch,
  type SoftCatchInput,
  type SoftCatchOutput,
  type SoftCatchState,
} from "../../src/trainer/soft-catch.js";

const OPEN_RANGE = { minW: 0, maxW: 2000 };

function input(overrides: Partial<SoftCatchInput> = {}): SoftCatchInput {
  return {
    mode: "erg",
    stepChanged: false,
    targetW: 300,
    learnedOffsetW: 0,
    trainerRange: OPEN_RANGE,
    prescribedCadence: null,
    cadenceRpm: 90,
    actualPowerW: 300,
    ...overrides,
  };
}

function repeat(ticks: number, overrides: Partial<SoftCatchInput> = {}): SoftCatchInput[] {
  return Array.from({ length: ticks }, () => input(overrides));
}

function run(
  inputs: readonly SoftCatchInput[],
  start: SoftCatchState = INITIAL_SOFT_CATCH_STATE,
): readonly SoftCatchOutput[] {
  const outputs: SoftCatchOutput[] = [];
  let state = start;
  for (const tick of inputs) {
    const output = stepSoftCatch(state, tick);
    outputs.push(output);
    state = output.state;
  }
  return outputs;
}

function phases(outputs: readonly SoftCatchOutput[]): string[] {
  return outputs.map((output) => output.state.phase.kind);
}

function ergWatts(outputs: readonly SoftCatchOutput[]): (number | null)[] {
  return outputs.map((output) =>
    output.command.kind === "power_match" ? null : output.command.ergW,
  );
}

function eventKinds(outputs: readonly SoftCatchOutput[]): string[] {
  return outputs.map((output) => output.events.map((event) => event.kind).join());
}

function triggerTick(outputs: readonly SoftCatchOutput[]): number {
  return outputs.findIndex((output) => output.state.phase.kind === "relief");
}

const riding = repeat(15);

describe("Soft-Catch spiral recovery", () => {
  it("relieves a collapsing ERG interval, waits for spin-up, ramps back over 6 s, and refreezes", () => {
    const outputs = run([
      ...riding,
      input({ cadenceRpm: 62, actualPowerW: 270 }),
      input({ cadenceRpm: 52, actualPowerW: 240 }),
      input({ cadenceRpm: 45, actualPowerW: 210 }),
      input({ cadenceRpm: 40, actualPowerW: 190 }),
      input({ cadenceRpm: 50, actualPowerW: 100 }),
      input({ cadenceRpm: 60, actualPowerW: 105 }),
      input({ cadenceRpm: 68, actualPowerW: 110 }),
      input({ cadenceRpm: 72, actualPowerW: 110 }),
      input({ cadenceRpm: 75, actualPowerW: 110 }),
      ...repeat(5, { cadenceRpm: 85, actualPowerW: 200 }),
      ...repeat(5),
    ]);
    const tail = outputs.slice(15);

    expect(phases(tail)).toEqual([
      "normal",
      "normal",
      "normal",
      "relief",
      "relief",
      "relief",
      "relief",
      "relief",
      "ramp_back",
      "ramp_back",
      "ramp_back",
      "ramp_back",
      "ramp_back",
      "normal",
      "normal",
      "normal",
      "normal",
      "normal",
      "normal",
    ]);
    expect(ergWatts(tail)).toEqual([
      null,
      null,
      null,
      110,
      110,
      110,
      110,
      110,
      142,
      173,
      205,
      237,
      268,
      300,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(tail[3]?.command).toEqual({ kind: "relief", ergW: 110, resistancePercent: 15 });
    expect(tail[3]?.events).toEqual([
      { kind: "erg_paused", pillKey: "trainer.softCatch.ergPaused" },
    ]);
    expect(eventKinds(tail).filter((kinds) => kinds !== "")).toEqual(["erg_paused", "erg_resumed"]);
    expect(eventKinds(tail)[8]).toBe("erg_resumed");
    expect(tail.map((output) => output.freezeAdaptation)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it("ramps back to the target plus the learned offset, inside the trainer range", () => {
    const collapse = [...riding, ...repeat(2, { cadenceRpm: 0, actualPowerW: 0 })];
    const spinUp = repeat(8, { cadenceRpm: 90, learnedOffsetW: 12 });
    expect(ergWatts(run([...collapse, ...spinUp]).slice(18))).toEqual([
      144,
      177,
      211,
      245,
      278,
      312,
      null,
    ]);
    const capped = repeat(8, {
      cadenceRpm: 90,
      learnedOffsetW: 12,
      trainerRange: { minW: 0, maxW: 280 },
    });
    expect(ergWatts(run([...collapse, ...capped]).slice(18))).toEqual([
      138,
      167,
      195,
      223,
      252,
      280,
      null,
    ]);
  });

  it("relieves at 45% of a lower target", () => {
    const outputs = run(repeat(2, { targetW: 200, cadenceRpm: 0, actualPowerW: 0 }));
    expect(outputs[1]?.command).toEqual({ kind: "relief", ergW: 90, resistancePercent: 15 });
  });
});

describe("Soft-Catch trigger", () => {
  it("fires after 2 s at zero cadence without needing a power reading", () => {
    const outputs = run(repeat(2, { cadenceRpm: 0, actualPowerW: null }));
    expect(phases(outputs)).toEqual(["normal", "relief"]);
  });

  it("needs low cadence and low power together for 3 s", () => {
    const strongPower = run(repeat(10, { cadenceRpm: 50, actualPowerW: 255 }));
    expect(triggerTick(strongPower)).toBe(-1);
    const weakPower = run(repeat(3, { cadenceRpm: 50, actualPowerW: 254 }));
    expect(phases(weakPower)).toEqual(["normal", "normal", "relief"]);
    const interrupted = run([
      ...repeat(2, { cadenceRpm: 50, actualPowerW: 200 }),
      input({ cadenceRpm: 50, actualPowerW: 290 }),
      ...repeat(3, { cadenceRpm: 50, actualPowerW: 200 }),
    ]);
    expect(triggerTick(interrupted)).toBe(5);
    expect(triggerTick(run(repeat(10, { cadenceRpm: 55, actualPowerW: 100 })))).toBe(-1);
    expect(triggerTick(run(repeat(10, { cadenceRpm: 50, actualPowerW: null })))).toBe(-1);
  });

  it("catches a 20 rpm drop below 65 rpm from the 15 s interval baseline", () => {
    const fromNinety = run([...riding, ...repeat(3, { cadenceRpm: 62, actualPowerW: 200 })]);
    expect(triggerTick(fromNinety)).toBe(17);
    const fromEighty = run([
      ...repeat(15, { cadenceRpm: 80 }),
      ...repeat(10, { cadenceRpm: 62, actualPowerW: 200 }),
    ]);
    expect(triggerTick(fromEighty)).toBe(-1);
    const exactlyTwenty = run([
      ...repeat(15, { cadenceRpm: 84 }),
      ...repeat(3, { cadenceRpm: 64, actualPowerW: 200 }),
    ]);
    expect(triggerTick(exactlyTwenty)).toBe(17);
  });

  it("builds the baseline only from this step's last 15 s of pedaling", () => {
    const tooFewSamples = run([
      input({ stepChanged: true }),
      ...repeat(3),
      ...repeat(5, { cadenceRpm: 62, actualPowerW: 200 }),
    ]);
    expect(triggerTick(tooFewSamples)).toBe(-1);
    const newStep = run([
      ...riding,
      input({ stepChanged: true, cadenceRpm: 62, actualPowerW: 200 }),
      ...repeat(9, { cadenceRpm: 62, actualPowerW: 200 }),
    ]);
    expect(triggerTick(newStep)).toBe(-1);
    const oldPedaling = run([
      ...repeat(15, { cadenceRpm: 90 }),
      ...repeat(15, { cadenceRpm: 70 }),
      ...repeat(3, { cadenceRpm: 62, actualPowerW: 200 }),
    ]);
    expect(triggerTick(oldPedaling)).toBe(-1);
  });

  it("stays off during strength drills prescribed below 65 rpm", () => {
    const drill = run(
      repeat(10, { prescribedCadence: { low: 55, high: 65 }, cadenceRpm: 0, actualPowerW: 0 }),
    );
    expect(triggerTick(drill)).toBe(-1);
    const notDrill = run(
      repeat(2, { prescribedCadence: { low: 60, high: 70 }, cadenceRpm: 0, actualPowerW: 0 }),
    );
    expect(triggerTick(notDrill)).toBe(1);
  });

  it("stays off below 120 W, outside ERG, and without cadence data", () => {
    expect(triggerTick(run(repeat(10, { targetW: 119, cadenceRpm: 0, actualPowerW: 0 })))).toBe(-1);
    expect(triggerTick(run(repeat(2, { targetW: 120, cadenceRpm: 0, actualPowerW: 0 })))).toBe(1);
    for (const mode of ["resistance", "slope"] as const) {
      expect(triggerTick(run(repeat(10, { mode, cadenceRpm: 0, actualPowerW: 0 })))).toBe(-1);
    }
    expect(triggerTick(run(repeat(10, { cadenceRpm: null, actualPowerW: 0 })))).toBe(-1);
  });
});

describe("Soft-Catch across a step change", () => {
  const inRelief = run(repeat(2, { cadenceRpm: 0, actualPowerW: 0 })).at(-1)?.state;

  it("keeps relief into the next hard step at that step's relief watts and restarts the spin-up count", () => {
    if (inRelief === undefined) throw new Error("relief not reached");
    const outputs = run(
      [
        input({ cadenceRpm: 75 }),
        input({ stepChanged: true, targetW: 200, cadenceRpm: 75 }),
        input({ targetW: 200, cadenceRpm: 75 }),
      ],
      inRelief,
    );
    expect(phases(outputs)).toEqual(["relief", "relief", "ramp_back"]);
    expect(outputs[1]?.command).toEqual({ kind: "relief", ergW: 90, resistancePercent: 15 });
    expect(outputs[1]?.freezeAdaptation).toBe(true);
    expect(eventKinds(outputs)).toEqual(["", "", "erg_resumed"]);
  });

  it("holds relief at low cadence through a step change until the rider spins up", () => {
    if (inRelief === undefined) throw new Error("relief not reached");
    const outputs = run(
      [
        input({ stepChanged: true, targetW: 288, cadenceRpm: 60, actualPowerW: 110 }),
        ...repeat(10, { targetW: 288, cadenceRpm: 60, actualPowerW: 110 }),
        ...repeat(8, { targetW: 288, cadenceRpm: 90, actualPowerW: 110 }),
      ],
      inRelief,
    );
    expect(ergWatts(outputs)).toEqual([
      ...Array.from({ length: 12 }, () => 110),
      140,
      169,
      199,
      229,
      258,
      288,
      null,
    ]);
    expect(eventKinds(outputs).filter((kinds) => kinds !== "")).toEqual(["erg_resumed"]);
    expect(eventKinds(outputs)[12]).toBe("erg_resumed");
  });

  it("restarts a 6 s ramp from the current watts toward the new target when the step changes mid-ramp", () => {
    if (inRelief === undefined) throw new Error("relief not reached");
    const outputs = run(
      [
        ...repeat(2, { cadenceRpm: 90 }),
        input({ stepChanged: true, targetW: 360, cadenceRpm: 90 }),
        ...repeat(5, { targetW: 360, cadenceRpm: 90 }),
      ],
      inRelief,
    );
    expect(phases(outputs)).toEqual([
      "relief",
      "ramp_back",
      "ramp_back",
      "ramp_back",
      "ramp_back",
      "ramp_back",
      "ramp_back",
      "normal",
    ]);
    expect(ergWatts(outputs)).toEqual([110, 142, 178, 215, 251, 287, 324, 360]);
    expect(eventKinds(outputs).filter((kinds) => kinds !== "")).toEqual(["erg_resumed"]);
  });

  it("resumes at once when the next step is easy, not ERG, or a strength drill", () => {
    if (inRelief === undefined) throw new Error("relief not reached");
    for (const next of [
      { targetW: 100 },
      { mode: "resistance" as const },
      { prescribedCadence: { low: 55, high: 65 } },
    ]) {
      const [output] = run(
        [input({ stepChanged: true, cadenceRpm: 40, actualPowerW: 100, ...next })],
        inRelief,
      );
      expect(output?.state.phase.kind).toBe("normal");
      expect(output?.command).toEqual({ kind: "power_match" });
      expect(output?.freezeAdaptation).toBe(false);
      expect(output?.events).toEqual([{ kind: "erg_resumed" }]);
    }
  });

  it("returns to normal when the rider leaves ERG mid-ramp", () => {
    if (inRelief === undefined) throw new Error("relief not reached");
    const outputs = run(
      [...repeat(3, { cadenceRpm: 90 }), input({ mode: "resistance", cadenceRpm: 90 })],
      inRelief,
    );
    expect(phases(outputs)).toEqual(["relief", "ramp_back", "ramp_back", "normal"]);
    expect(outputs[3]?.command).toEqual({ kind: "power_match" });
    expect(outputs[3]?.freezeAdaptation).toBe(false);
    expect(outputs[3]?.events).toEqual([]);
  });
});

const arbitraryTick = fc.record({
  mode: fc.constantFrom("erg" as const, "erg" as const, "resistance" as const, "slope" as const),
  stepChanged: fc.integer({ min: 0, max: 19 }).map((roll) => roll === 0),
  targetW: fc.integer({ min: 0, max: 600 }),
  learnedOffsetW: fc.integer({ min: -60, max: 80 }),
  prescribedCadence: fc.option(
    fc.integer({ min: 40, max: 110 }).map((low) => ({ low, high: low + 10 })),
    { nil: null },
  ),
  cadenceRpm: fc.option(fc.integer({ min: 0, max: 130 }), { nil: null }),
  actualPowerW: fc.option(fc.integer({ min: 0, max: 700 }), { nil: null }),
});

describe("Soft-Catch invariants", () => {
  it("keeps commands in the trainer range and pairs every pause with one resume", () => {
    fc.assert(
      fc.property(
        fc.array(arbitraryTick, { maxLength: 150 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 100, max: 2000 }),
        (ticks, minW, spanW) => {
          const trainerRange = { minW, maxW: minW + spanW };
          let state = INITIAL_SOFT_CATCH_STATE;
          let paused = false;
          for (const tick of ticks) {
            const output = stepSoftCatch(state, { ...tick, trainerRange });
            if (output.command.kind !== "power_match") {
              expect(output.command.ergW).toBeGreaterThanOrEqual(trainerRange.minW);
              expect(output.command.ergW).toBeLessThanOrEqual(trainerRange.maxW);
            }
            for (const event of output.events) {
              expect(event.kind).toBe(paused ? "erg_resumed" : "erg_paused");
              paused = !paused;
            }
            expect(paused).toBe(output.state.phase.kind === "relief");
            expect(output.freezeAdaptation || output.state.phase.kind === "normal").toBe(true);
            expect(output.state.stepCadenceRpm.length).toBeLessThanOrEqual(15);
            state = output.state;
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
