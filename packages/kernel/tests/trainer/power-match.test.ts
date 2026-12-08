import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  INITIAL_POWER_MATCH_STATE,
  offsetBoundsW,
  powerMatchOffsetW,
  stepPowerMatch,
  type PowerMatchInput,
  type PowerMatchOutput,
  type PowerMatchState,
} from "../../src/trainer/power-match.js";

const OPEN_RANGE = { minW: 0, maxW: 2000 };

function input(overrides: Partial<PowerMatchInput> = {}): PowerMatchInput {
  return {
    mode: "erg",
    targetW: 250,
    stepChanged: false,
    cadenceRpm: 90,
    pmW: 250,
    trainerW: 250,
    freezeAdaptation: false,
    trainerRange: OPEN_RANGE,
    ...overrides,
  };
}

function run(
  start: PowerMatchState,
  inputs: readonly PowerMatchInput[],
): readonly PowerMatchOutput[] {
  const outputs: PowerMatchOutput[] = [];
  let state = start;
  for (const tick of inputs) {
    const output = stepPowerMatch(state, tick);
    outputs.push(output);
    state = output.state;
  }
  return outputs;
}

function runHolding(
  start: PowerMatchState,
  inputs: readonly PowerMatchInput[],
): readonly PowerMatchOutput[] {
  const outputs: PowerMatchOutput[] = [];
  let state = start;
  for (const tick of inputs) {
    const output = stepPowerMatch(state, { ...tick, trainerW: state.lastCommandW });
    outputs.push(output);
    state = output.state;
  }
  return outputs;
}

function repeat(ticks: number, overrides: Partial<PowerMatchInput> = {}): PowerMatchInput[] {
  return Array.from({ length: ticks }, () => input(overrides));
}

function lastState(outputs: readonly PowerMatchOutput[]): PowerMatchState {
  const last = outputs.at(-1);
  if (last === undefined) throw new Error("no ticks ran");
  return last.state;
}

function commands(outputs: readonly PowerMatchOutput[]): number[] {
  return outputs.map((output) => output.commandW);
}

function settledWithOffset(offsetW: number, targetW = 250): PowerMatchState {
  return {
    ...INITIAL_POWER_MATCH_STATE,
    learnedOffsetW: offsetW,
    appliedOffsetW: offsetW,
    settledErgS: 4,
    previousCadenceRpm: 90,
    lastValidPmW: targetW,
    lastCommandW: targetW + offsetW,
  };
}

interface ErgTrace {
  readonly pmW: number[];
  readonly commandW: number[];
  readonly offsetW: number[];
}

function simulateErg(options: {
  readonly biasW: number;
  readonly ticks: number;
  readonly targetAt: (tick: number) => number;
}): ErgTrace {
  const lagTicks = 2;
  const startW = options.targetAt(0);
  const trace: ErgTrace = { pmW: [], commandW: [], offsetW: [] };
  let state = INITIAL_POWER_MATCH_STATE;
  let trainerW = startW;
  for (let tick = 0; tick < options.ticks; tick++) {
    trainerW = trace.commandW[tick - lagTicks] ?? startW;
    const pmW = trainerW - options.biasW;
    const targetW = options.targetAt(tick);
    const output = stepPowerMatch(
      state,
      input({
        targetW,
        stepChanged: tick === 0 || options.targetAt(tick - 1) !== targetW,
        pmW,
        trainerW,
      }),
    );
    state = output.state;
    trace.pmW.push(pmW);
    trace.commandW.push(output.commandW);
    trace.offsetW.push(powerMatchOffsetW(state, targetW));
  }
  return trace;
}

function directionChanges(values: readonly number[]): number {
  const moves = values
    .slice(1)
    .map((value, index) => Math.sign(value - (values[index] ?? value)))
    .filter((move) => move !== 0);
  return moves.slice(1).filter((move, index) => move !== moves[index]).length;
}

describe("PowerMatch command", () => {
  it("commands the target plus the learned offset, rounded and clamped to the trainer", () => {
    expect(
      stepPowerMatch(settledWithOffset(12.4), input({ freezeAdaptation: true })).commandW,
    ).toBe(262);
    const capped = stepPowerMatch(
      settledWithOffset(12),
      input({ freezeAdaptation: true, trainerRange: { minW: 0, maxW: 255 } }),
    );
    expect(capped.commandW).toBe(255);
    const floored = stepPowerMatch(
      settledWithOffset(-20),
      input({ targetW: 60, freezeAdaptation: true, trainerRange: { minW: 50, maxW: 2000 } }),
    );
    expect(floored.commandW).toBe(50);
  });

  it("converges on a trainer that reads 15 W high without hunting", () => {
    const trace = simulateErg({ biasW: 15, ticks: 120, targetAt: () => 250 });
    expect(trace.pmW[0]).toBe(235);
    const errors = trace.pmW.map((pmW) => pmW - 250);
    errors.slice(30).forEach((errorW) => expect(Math.abs(errorW)).toBeLessThanOrEqual(3));
    expect(Math.max(...errors)).toBeLessThanOrEqual(5);
    expect(directionChanges(trace.offsetW)).toBeLessThanOrEqual(1);
    expect(trace.offsetW.at(-1)).toBeGreaterThanOrEqual(12);
    expect(trace.offsetW.at(-1)).toBeLessThanOrEqual(18);
  });

  it("keeps a matched trainer's offset at zero through an interval jump", () => {
    const trace = simulateErg({
      biasW: 0,
      ticks: 60,
      targetAt: (tick) => (tick < 30 ? 140 : 300),
    });
    trace.offsetW.forEach((offsetW) => expect(offsetW).toBe(0));
    expect(trace.commandW[30]).toBe(300);
  });

  it("ignores errors inside the 3 W deadband", () => {
    for (const pmW of [247, 253]) {
      const outputs = run(settledWithOffset(0), repeat(30, { pmW }));
      commands(outputs).forEach((commandW) => expect(commandW).toBe(250));
    }
    const outside = runHolding(settledWithOffset(0), repeat(2, { pmW: 246 }));
    expect(commands(outside)).toEqual([251, 252]);
  });

  it("moves the offset by at most 4 W per second", () => {
    const outputs = runHolding(settledWithOffset(0), repeat(8, { pmW: 190 }));
    expect(commands(outputs)).toEqual([254, 258, 262, 266, 270, 274, 278, 282]);
  });

  it("clamps the offset to 25% of a low target", () => {
    const up = runHolding(settledWithOffset(0), repeat(40, { targetW: 100, pmW: 40 }));
    expect(up.at(-1)?.commandW).toBe(125);
    const down = runHolding(settledWithOffset(0), repeat(40, { targetW: 100, pmW: 160 }));
    expect(down.at(-1)?.commandW).toBe(75);
  });

  it("clamps the offset to -60 W and +80 W at a high target", () => {
    const up = runHolding(settledWithOffset(0), repeat(60, { targetW: 400, pmW: 250 }));
    expect(up.at(-1)?.commandW).toBe(480);
    const down = runHolding(settledWithOffset(0), repeat(60, { targetW: 400, pmW: 550 }));
    expect(down.at(-1)?.commandW).toBe(340);
  });

  it("applies the clamp of the current target to an offset learned at a higher one", () => {
    const recovery = stepPowerMatch(
      settledWithOffset(40),
      input({ targetW: 100, stepChanged: true, pmW: 100 }),
    );
    expect(recovery.commandW).toBe(125);
    const back = stepPowerMatch(recovery.state, input({ targetW: 300, stepChanged: true }));
    expect(back.commandW).toBe(340);
  });

  it("adapts from the clamped offset, so a lower target responds at once", () => {
    const outputs = runHolding(settledWithOffset(40), repeat(3, { targetW: 100, pmW: 140 }));
    expect(commands(outputs)).toEqual([121, 117, 113]);
  });
});

describe("PowerMatch adaptation gates", () => {
  it("waits 4 s after a step jump before adapting", () => {
    const jump = [input({ stepChanged: true, pmW: 230 }), ...repeat(5, { pmW: 230 })];
    expect(commands(runHolding(settledWithOffset(0), jump))).toEqual([
      250, 250, 250, 250, 254, 258,
    ]);
  });

  it("does not adapt while cadence is unsteady, low, or missing", () => {
    const swinging = Array.from({ length: 10 }, (_, tick) =>
      input({ pmW: 230, cadenceRpm: tick % 2 === 0 ? 80 : 90 }),
    );
    commands(run(settledWithOffset(0), swinging)).forEach((commandW) => expect(commandW).toBe(250));
    commands(run(settledWithOffset(0), repeat(10, { pmW: 230, cadenceRpm: 45 }))).forEach(
      (commandW) => expect(commandW).toBe(250),
    );
    commands(run(settledWithOffset(0), repeat(10, { pmW: 230, cadenceRpm: null }))).forEach(
      (commandW) => expect(commandW).toBe(250),
    );
    const steadyAgain = runHolding(settledWithOffset(0), [
      input({ pmW: 230, cadenceRpm: 70 }),
      input({ pmW: 230, cadenceRpm: 78 }),
    ]);
    expect(commands(steadyAgain)).toEqual([250, 254]);
  });

  it("does not adapt while frozen or outside ERG, and re-settles after ERG resumes", () => {
    commands(run(settledWithOffset(0), repeat(10, { pmW: 230, freezeAdaptation: true }))).forEach(
      (commandW) => expect(commandW).toBe(250),
    );
    const outputs = runHolding(settledWithOffset(0), [
      ...repeat(5, { pmW: 230, mode: "slope" }),
      ...repeat(5, { pmW: 230 }),
    ]);
    expect(outputs.map((output) => output.state.learnedOffsetW)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 4, 8,
    ]);
  });
});

describe("PowerMatch with a rider who cannot hold the target", () => {
  function rideTorqueLimited(riderLimitW: number, ticks: number): number[] {
    const targetW = 288;
    const commandsW: number[] = [];
    let state = settledWithOffset(0, targetW);
    let heldW = targetW;
    for (let tick = 0; tick < ticks; tick++) {
      const deliveredW = Math.min(heldW, riderLimitW);
      const output = stepPowerMatch(
        state,
        input({ targetW, pmW: deliveredW, trainerW: deliveredW }),
      );
      commandsW.push(output.commandW);
      heldW = output.commandW;
      state = output.state;
    }
    return commandsW;
  }

  it("does not learn the shortfall as trainer bias when the trainer reads the rider's real power", () => {
    expect(new Set(rideTorqueLimited(262, 60))).toEqual(new Set([288]));
  });
});

describe("PowerMatch trainer hold gate", () => {
  it("adapts only while the trainer reads within 10 W of the watts it was last sent", () => {
    const lagging = run(settledWithOffset(0), repeat(5, { pmW: 230, trainerW: 239 }));
    commands(lagging).forEach((commandW) => expect(commandW).toBe(250));
    const holding = run(settledWithOffset(0), [input({ pmW: 230, trainerW: 240 })]);
    expect(commands(holding)).toEqual([254]);
    const silent = run(settledWithOffset(0), repeat(5, { pmW: 230, trainerW: null }));
    commands(silent).forEach((commandW) => expect(commandW).toBe(250));
  });

  it("waits for a slow trainer to reach a new command before adapting again", () => {
    const outputs = run(settledWithOffset(0), [
      input({ pmW: 230, trainerW: 250 }),
      input({ pmW: 232, trainerW: 242 }),
      input({ pmW: 238, trainerW: 248 }),
    ]);
    expect(commands(outputs)).toEqual([254, 254, 256]);
  });
});

describe("PowerMatch after a freeze", () => {
  it("does not adapt to power seen while frozen once the freeze lifts", () => {
    const relief = repeat(5, { targetW: 300, pmW: 110, trainerW: 110, freezeAdaptation: true });
    const rampBack = [142, 173, 205, 237, 268, 300, 300, 300].map((watts) =>
      input({ targetW: 300, pmW: watts, trainerW: watts, freezeAdaptation: true }),
    );
    const released = repeat(6, { targetW: 300, pmW: 300, trainerW: 300 });
    const outputs = run(settledWithOffset(0), [...relief, ...rampBack, ...released]);
    expect(commands(outputs).slice(-6)).toEqual([300, 300, 300, 300, 300, 300]);
  });
});

describe("PowerMatch power meter dropout", () => {
  const silentPm = { pmW: null, trainerW: 270 };

  it("holds, falls back to trainer power, decays, reconnects, and blends back", () => {
    const outputs = run(settledWithOffset(20), [
      input({ pmW: 250, trainerW: 270, freezeAdaptation: true }),
      ...repeat(15, silentPm),
      input({ pmW: 251, trainerW: 250 }),
      input({ pmW: 252, trainerW: 250 }),
      input({ pmW: 253, trainerW: 250 }),
      ...repeat(6, { pmW: 250, trainerW: 270, freezeAdaptation: true }),
    ]);
    const sources = outputs.map((output) => output.powerSource);
    const events = outputs.map((output) => output.events.map((event) => event.kind).join());

    expect(sources.slice(0, 3)).toEqual(["pm", "pm", "pm"]);
    expect(outputs.slice(0, 3).map((output) => output.displayPowerW)).toEqual([250, 250, 250]);
    expect(commands(outputs).slice(0, 3)).toEqual([270, 270, 270]);

    expect(sources.slice(3, 18)).toEqual(Array.from({ length: 15 }, () => "trainer"));
    expect(events[3]).toBe("pm_lost");
    expect(events.filter((kinds) => kinds === "pm_lost")).toHaveLength(1);
    expect(outputs[3]?.displayPowerW).toBe(270);
    expect(commands(outputs).slice(3, 14)).toEqual([
      268, 266, 264, 262, 260, 258, 256, 254, 252, 250, 250,
    ]);

    expect(events[18]).toBe("pm_restored");
    expect(events.filter((kinds) => kinds === "pm_restored")).toHaveLength(1);
    expect(sources[18]).toBe("pm");
    expect(outputs[18]?.displayPowerW).toBe(253);
    expect(commands(outputs).slice(18)).toEqual([254, 258, 262, 266, 270, 270, 270]);

    commands(outputs)
      .slice(1)
      .forEach((commandW, index) =>
        expect(Math.abs(commandW - (commands(outputs)[index] ?? commandW))).toBeLessThanOrEqual(4),
      );
  });

  it("caps the fallback decay at 4 W per second for a large offset", () => {
    const outputs = run(settledWithOffset(60), [
      ...repeat(3, { pmW: null, trainerW: 310, targetW: 300 }),
      ...repeat(3, { pmW: null, trainerW: 310, targetW: 300 }),
    ]);
    expect(commands(outputs)).toEqual([360, 360, 356, 352, 348, 344]);
  });

  it("needs 3 consecutive valid packets to reconnect", () => {
    const lost = lastState(run(settledWithOffset(0), repeat(3, silentPm)));
    const outputs = run(lost, [
      input({ pmW: 250 }),
      input({ pmW: 250 }),
      input({ pmW: null }),
      input({ pmW: 250 }),
      input({ pmW: 20 }),
      input({ pmW: 250 }),
      input({ pmW: 250 }),
      input({ pmW: 250 }),
    ]);
    expect(outputs.map((output) => output.powerSource)).toEqual([
      "trainer",
      "trainer",
      "trainer",
      "trainer",
      "trainer",
      "trainer",
      "trainer",
      "pm",
    ]);
    expect(outputs.at(-1)?.events).toEqual([{ kind: "pm_restored" }]);
  });

  it("does not count coasting or soft pedaling as a dropout", () => {
    const outputs = run(settledWithOffset(10), [
      ...repeat(10, { pmW: null, trainerW: 0, cadenceRpm: 0 }),
      ...repeat(10, { pmW: 0, trainerW: 0, cadenceRpm: 0 }),
      ...repeat(10, { pmW: 18, trainerW: 22, cadenceRpm: 60 }),
    ]);
    outputs.forEach((output) => {
      expect(output.powerSource).toBe("pm");
      expect(output.events).toEqual([]);
    });
    expect(outputs.slice(0, 20).map((output) => output.displayPowerW)).toEqual(
      Array.from({ length: 20 }, () => 0),
    );
    expect(outputs.at(-1)?.displayPowerW).toBe(18);
  });

  it("treats a power meter stuck at zero while the trainer sees effort as a dropout", () => {
    const outputs = run(settledWithOffset(0), repeat(3, { pmW: 0, trainerW: 200 }));
    expect(outputs.map((output) => output.powerSource)).toEqual(["pm", "pm", "trainer"]);
    expect(outputs[2]?.events).toEqual([{ kind: "pm_lost", pillKey: "trainer.powerMatch.pmLost" }]);
  });

  it("uses cadence to detect pedaling when the trainer reports no power", () => {
    const outputs = run(settledWithOffset(0), repeat(3, { pmW: null, trainerW: null }));
    expect(outputs.map((output) => output.powerSource)).toEqual(["pm", "pm", "trainer"]);
    expect(outputs[2]?.displayPowerW).toBeNull();
  });
});

const arbitraryTick = fc.record({
  mode: fc.constantFrom("erg" as const, "resistance" as const, "slope" as const),
  targetW: fc.integer({ min: 0, max: 1200 }),
  stepChanged: fc.boolean(),
  cadenceRpm: fc.option(fc.integer({ min: 0, max: 160 }), { nil: null }),
  pmW: fc.option(fc.integer({ min: 0, max: 1500 }), { nil: null }),
  trainerW: fc.option(fc.integer({ min: 0, max: 1500 }), { nil: null }),
  freezeAdaptation: fc.boolean(),
});

const arbitraryRange = fc
  .tuple(fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 2300 }))
  .map(([minW, spanW]) => ({ minW, maxW: minW + spanW }));

describe("PowerMatch invariants", () => {
  it("keeps every command within the trainer range and the offset clamp", () => {
    fc.assert(
      fc.property(fc.array(arbitraryTick, { maxLength: 120 }), arbitraryRange, (ticks, range) => {
        let state = INITIAL_POWER_MATCH_STATE;
        let lastEvent: string | null = null;
        for (const tick of ticks) {
          const output = stepPowerMatch(state, { ...tick, trainerRange: range });
          const { lowW, highW } = offsetBoundsW(tick.targetW);
          expect(output.commandW).toBeGreaterThanOrEqual(range.minW);
          expect(output.commandW).toBeLessThanOrEqual(range.maxW);
          if (output.commandW > range.minW && output.commandW < range.maxW) {
            expect(output.commandW - tick.targetW).toBeGreaterThanOrEqual(lowW - 0.5);
            expect(output.commandW - tick.targetW).toBeLessThanOrEqual(highW + 0.5);
          }
          const offsetStepW =
            powerMatchOffsetW(output.state, tick.targetW) - powerMatchOffsetW(state, tick.targetW);
          expect(Math.abs(offsetStepW)).toBeLessThanOrEqual(4 + 1e-9);
          expect(output.state.learnedOffsetW).toBeGreaterThanOrEqual(-60);
          expect(output.state.learnedOffsetW).toBeLessThanOrEqual(80);
          for (const event of output.events) {
            expect(event.kind).not.toBe(lastEvent);
            lastEvent = event.kind;
          }
          state = output.state;
        }
      }),
      { numRuns: 500 },
    );
  });
});
