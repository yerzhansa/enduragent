import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  INITIAL_VIRTUAL_SPEED_STATE,
  steadySpeedMps,
  stepVirtualSpeed,
  type VirtualSpeedInput,
  type VirtualSpeedState,
} from "../../src/trainer/virtual-speed.js";

const RIDER_KG = 75;
const SYSTEM_KG = RIDER_KG + 8;
const DRAG = 0.5 * 1.225 * 0.32;

function roadPowerW(speedMps: number, riderKg: number, gradePercent: number): number {
  const massKg = riderKg + 8;
  const theta = Math.atan(gradePercent / 100);
  const gravityAndRollingN = massKg * 9.80665 * (0.004 * Math.cos(theta) + Math.sin(theta));
  return (gravityAndRollingN + DRAG * speedMps ** 2) * speedMps;
}

function cardanoFlatSpeedMps(powerW: number, massKg: number): number {
  const p = (massKg * 9.80665 * 0.004) / DRAG;
  const q = -powerW / DRAG;
  const root = Math.sqrt((q / 2) ** 2 + (p / 3) ** 3);
  return Math.cbrt(-q / 2 + root) + Math.cbrt(-q / 2 - root);
}

function ride(
  start: VirtualSpeedState,
  inputs: readonly VirtualSpeedInput[],
): readonly VirtualSpeedState[] {
  const states: VirtualSpeedState[] = [];
  let state = start;
  for (const input of inputs) {
    state = stepVirtualSpeed(state, input);
    states.push(state);
  }
  return states;
}

function ergTicks(powerW: number, ticks: number): readonly VirtualSpeedInput[] {
  return Array.from({ length: ticks }, () => ({
    powerW,
    riderKg: RIDER_KG,
    mode: "erg" as const,
    simGradePercent: 0,
  }));
}

describe("steadySpeedMps", () => {
  it("matches the closed-form flat-road speed for 200 W and a 75 kg rider", () => {
    const speed = steadySpeedMps({ powerW: 200, riderKg: RIDER_KG, gradePercent: 0 });
    expect(speed).toBeCloseTo(cardanoFlatSpeedMps(200, SYSTEM_KG), 9);
    expect(speed).toBeGreaterThan(9.5);
    expect(speed).toBeLessThan(9.55);
    expect(Math.abs(roadPowerW(speed, RIDER_KG, 0) - 200)).toBeLessThan(1e-6);
  });

  it("matches the closed form across flat-road powers from any warm start", () => {
    for (const powerW of [1, 50, 150, 300, 600, 1200, 2500]) {
      for (const guessMps of [0, 3, 12, 40]) {
        const speed = steadySpeedMps({ powerW, riderKg: RIDER_KG, gradePercent: 0 }, guessMps);
        expect(speed).toBeCloseTo(cardanoFlatSpeedMps(powerW, SYSTEM_KG), 9);
      }
    }
  });

  it("rises strictly with power", () => {
    const speeds = Array.from({ length: 41 }, (_, index) =>
      steadySpeedMps({ powerW: index * 25, riderKg: RIDER_KG, gradePercent: 0 }),
    );
    speeds.slice(1).forEach((speed, index) => expect(speed).toBeGreaterThan(speeds[index] ?? 0));
  });

  it("slows on climbs and speeds up on descents at the same power", () => {
    const at = (gradePercent: number): number =>
      steadySpeedMps({ powerW: 250, riderKg: RIDER_KG, gradePercent });
    expect(at(-5)).toBeGreaterThan(at(0));
    expect(at(0)).toBeGreaterThan(at(5));
    expect(at(5)).toBeGreaterThan(at(10));
  });

  it("stands still on flat and uphill roads without power", () => {
    expect(steadySpeedMps({ powerW: 0, riderKg: RIDER_KG, gradePercent: 0 })).toBe(0);
    expect(steadySpeedMps({ powerW: 0, riderKg: RIDER_KG, gradePercent: 6 })).toBe(0);
  });

  it("finds the terminal descent speed without power, not the standing root", () => {
    const speed = steadySpeedMps({ powerW: 0, riderKg: RIDER_KG, gradePercent: -6 }, 0);
    const theta = Math.atan(-0.06);
    const pull = SYSTEM_KG * 9.80665 * (0.004 * Math.cos(theta) + Math.sin(theta));
    expect(speed).toBeCloseTo(Math.sqrt(-pull / DRAG), 9);
    expect(Math.abs(roadPowerW(speed, RIDER_KG, -6))).toBeLessThan(1e-6);
  });

  it("treats negative or non-finite power as no power", () => {
    const still = steadySpeedMps({ powerW: 0, riderKg: RIDER_KG, gradePercent: 0 });
    expect(steadySpeedMps({ powerW: -40, riderKg: RIDER_KG, gradePercent: 0 })).toBe(still);
    expect(steadySpeedMps({ powerW: Number.NaN, riderKg: RIDER_KG, gradePercent: 0 })).toBe(still);
  });

  it("leaves a residual under 1e-6 W for any power, grade, rider, and warm start", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 2500, noNaN: true }),
        fc.double({ min: -25, max: 25, noNaN: true }),
        fc.double({ min: 30, max: 150, noNaN: true }),
        fc.double({ min: 0, max: 60, noNaN: true }),
        (powerW, gradePercent, riderKg, guessMps) => {
          const speed = steadySpeedMps({ powerW, riderKg, gradePercent }, guessMps);
          expect(Number.isFinite(speed)).toBe(true);
          expect(speed).toBeGreaterThanOrEqual(0);
          expect(Math.abs(roadPowerW(speed, riderKg, gradePercent) - powerW)).toBeLessThan(1e-6);
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe("stepVirtualSpeed", () => {
  it("reaches steady speed at once and integrates distance at 1 Hz", () => {
    const states = ride(INITIAL_VIRTUAL_SPEED_STATE, ergTicks(200, 10));
    const steady = cardanoFlatSpeedMps(200, SYSTEM_KG);
    states.forEach((state) => expect(state.speedMps).toBeCloseTo(steady, 9));
    expect(states.at(-1)?.distanceM).toBeCloseTo(10 * steady, 6);
  });

  it("ignores the sim grade in ERG and resistance and applies it in slope mode", () => {
    const climb = { powerW: 250, riderKg: RIDER_KG, simGradePercent: 8 };
    const flat = steadySpeedMps({ powerW: 250, riderKg: RIDER_KG, gradePercent: 0 });
    const uphill = steadySpeedMps({ powerW: 250, riderKg: RIDER_KG, gradePercent: 8 });
    const step = (mode: VirtualSpeedInput["mode"]): number =>
      stepVirtualSpeed(INITIAL_VIRTUAL_SPEED_STATE, { ...climb, mode }).speedMps;
    expect(step("erg")).toBe(flat);
    expect(step("resistance")).toBe(flat);
    expect(step("slope")).toBe(uphill);
  });

  it("coasts down with inertia when power stops and then stays at rest", () => {
    const [cruise] = ride(INITIAL_VIRTUAL_SPEED_STATE, ergTicks(200, 1));
    if (cruise === undefined) throw new Error("no cruise state");
    const coast = ride(cruise, ergTicks(0, 180));
    const firstDropMps = cruise.speedMps - (coast[0]?.speedMps ?? 0);
    const expectedDecel = (SYSTEM_KG * 9.80665 * 0.004 + DRAG * cruise.speedMps ** 2) / SYSTEM_KG;
    expect(firstDropMps).toBeGreaterThan(0.9 * expectedDecel);
    expect(firstDropMps).toBeLessThan(1.05 * expectedDecel);
    const stopIndex = coast.findIndex((state) => state.speedMps === 0);
    expect(stopIndex).toBeGreaterThan(60);
    expect(stopIndex).toBeLessThan(180);
    coast.slice(0, stopIndex).forEach((state, index) => {
      const previous = index === 0 ? cruise : coast[index - 1];
      expect(state.speedMps).toBeLessThan(previous?.speedMps ?? 0);
    });
    const stopped = coast.slice(stopIndex);
    stopped.forEach((state) => {
      expect(state.speedMps).toBe(0);
      expect(state.distanceM).toBe(stopped[0]?.distanceM);
    });
  });

  it("never slows faster than coasting when power drops but does not stop", () => {
    const [hard] = ride(INITIAL_VIRTUAL_SPEED_STATE, ergTicks(500, 1));
    if (hard === undefined) throw new Error("no hard state");
    const [easy] = ride(hard, ergTicks(60, 1));
    const [coasting] = ride(hard, ergTicks(0, 1));
    expect(easy?.speedMps).toBe(coasting?.speedMps);
    const settled = ride(hard, ergTicks(60, 300)).at(-1);
    expect(settled?.speedMps).toBeCloseTo(cardanoFlatSpeedMps(60, SYSTEM_KG), 9);
  });

  it("rolls to the terminal speed on a descent without power", () => {
    const descent = Array.from({ length: 3 }, () => ({
      powerW: 0,
      riderKg: RIDER_KG,
      mode: "slope" as const,
      simGradePercent: -6,
    }));
    const terminal = steadySpeedMps({ powerW: 0, riderKg: RIDER_KG, gradePercent: -6 });
    ride(INITIAL_VIRTUAL_SPEED_STATE, descent).forEach((state) =>
      expect(state.speedMps).toBe(terminal),
    );
  });

  it("does not slow down when power rises", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 30, noNaN: true }),
        fc.integer({ min: 0, max: 1500 }),
        fc.integer({ min: 0, max: 500 }),
        fc.double({ min: -10, max: 15, noNaN: true }),
        (speedMps, powerW, extraW, simGradePercent) => {
          const start = { speedMps, distanceM: 0 };
          const base = { riderKg: RIDER_KG, mode: "slope" as const, simGradePercent };
          const lower = stepVirtualSpeed(start, { ...base, powerW });
          const higher = stepVirtualSpeed(start, { ...base, powerW: powerW + extraW });
          expect(higher.speedMps).toBeGreaterThanOrEqual(lower.speedMps);
          expect(higher.distanceM).toBe(higher.speedMps);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
