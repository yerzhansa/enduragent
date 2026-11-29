import type {
  PlanCalendarPlannedStep,
  PlanCalendarRideAlignment,
  PlanCalendarRideChart,
} from "@enduragent/coach-contract";

export const RIDE_CHART = Object.freeze({
  width: 720,
  height: 180,
  left: 44,
  right: 700,
  top: 24,
  bottom: 150,
});

export type ShapeTone = "warm-up" | "work" | "easy";

export interface ChartBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ChartShape {
  readonly key: string;
  readonly tone: ShapeTone;
  readonly points: string;
  readonly band: ChartBox | null;
}

export interface ChartMark {
  readonly key: string;
  readonly kind: "short" | "long";
  readonly seconds: number;
  readonly x: number;
  readonly gap: ChartBox | null;
}

export interface RideChartModel {
  readonly shapes: readonly ChartShape[];
  readonly lines: readonly string[];
  readonly marks: readonly ChartMark[];
  readonly grid: { readonly watts: number; readonly y: number };
  readonly ticks: readonly { readonly minutes: number; readonly x: number }[];
}

const MIN_BAND_HEIGHT = 3;

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function plannedHigh(step: PlanCalendarPlannedStep): number {
  const watts = step.watts;
  if (watts === null) return 0;
  switch (watts.kind) {
    case "steady":
      return watts.watts;
    case "range":
      return watts.high;
    case "ramp":
      return Math.max(watts.from, watts.to);
  }
}

function toneOf(step: PlanCalendarPlannedStep): ShapeTone {
  if (step.part === "warm-up") return "warm-up";
  return step.part === "main" || step.part === "interval" ? "work" : "easy";
}

function tickMinutes(totalMinutes: number): number {
  if (totalMinutes <= 40) return 10;
  if (totalMinutes <= 100) return 20;
  if (totalMinutes <= 200) return 30;
  return 60;
}

function doneUntilS(
  steps: readonly PlanCalendarPlannedStep[],
  alignment: PlanCalendarRideAlignment,
  firstStep: number,
): number | null {
  if (alignment.kind !== "laps") return null;
  const startS = steps[firstStep]?.startS ?? 0;
  const slot = alignment.slots.find((entry) => entry.firstStep === firstStep);
  return slot?.done.kind === "done" ? startS + Math.min(slot.done.seconds, slot.plannedS) : startS;
}

function gridWatts(topWatts: number): number {
  const step = topWatts > 200 ? 100 : 50;
  return Math.max(step, Math.floor((topWatts * 0.75) / step) * step);
}

export function rideChart(
  steps: readonly PlanCalendarPlannedStep[],
  alignment: PlanCalendarRideAlignment,
  chart: Extract<PlanCalendarRideChart, { kind: "power" }>,
): RideChartModel {
  const last = steps.at(-1);
  const totalS = Math.max(1, last === undefined ? 0 : last.startS + last.seconds);
  const doneWatts = chart.segments.flatMap((segment) =>
    segment.points.flatMap(([, watts]) => (watts === null ? [] : [watts])),
  );
  const highest = Math.max(1, ...steps.map(plannedHigh), ...doneWatts);
  const topWatts = Math.ceil((highest * 1.1) / 50) * 50;
  const x = (seconds: number) =>
    round(RIDE_CHART.left + (seconds / totalS) * (RIDE_CHART.right - RIDE_CHART.left));
  const y = (watts: number) =>
    round(RIDE_CHART.bottom - (watts / topWatts) * (RIDE_CHART.bottom - RIDE_CHART.top));
  const shapes = steps.map((step, index): ChartShape => {
    const left = x(step.startS);
    const right = x(step.startS + step.seconds);
    const watts = step.watts;
    const [from, to] =
      watts === null
        ? [topWatts, topWatts]
        : watts.kind === "ramp"
          ? [watts.from, watts.to]
          : [plannedHigh(step), plannedHigh(step)];
    const low = watts?.kind === "range" ? watts.low : null;
    const band =
      low === null || toneOf(step) !== "work"
        ? null
        : {
            x: left,
            y: y(plannedHigh(step)),
            width: round(right - left),
            height: Math.max(MIN_BAND_HEIGHT, round(y(low) - y(plannedHigh(step)))),
          };
    return {
      key: `step-${index}`,
      tone: watts === null ? "easy" : toneOf(step),
      points: `${left},${RIDE_CHART.bottom} ${left},${y(from)} ${right},${y(to)} ${right},${RIDE_CHART.bottom}`,
      band,
    };
  });
  const lines: string[] = [];
  let run: string[] = [];
  const endRun = (): void => {
    if (run.length > 1) lines.push(run.join(" "));
    run = [];
  };
  let doneUntil: number | null = null;
  for (const segment of chart.segments) {
    const startS = steps[segment.firstStep]?.startS ?? 0;
    if (doneUntil !== null && doneUntil < startS) endRun();
    doneUntil = doneUntilS(steps, alignment, segment.firstStep);
    for (const [offsetS, watts] of segment.points) {
      if (watts === null) {
        endRun();
        continue;
      }
      run.push(`${x(startS + offsetS)},${y(watts)}`);
    }
  }
  endRun();
  const marks =
    alignment.kind === "laps"
      ? alignment.slots.flatMap((slot, index): ChartMark[] => {
          const done = slot.done;
          const step = steps[slot.lastStep];
          if (step === undefined || toneOf(step) !== "work") return [];
          if (done.kind !== "done" || done.length.kind === "as-planned") return [];
          const startS = steps[slot.firstStep]?.startS ?? 0;
          const end = x(startS + slot.plannedS);
          if (done.length.kind === "long") {
            return [
              {
                key: `mark-${index}`,
                kind: "long",
                seconds: done.length.seconds,
                x: end,
                gap: null,
              },
            ];
          }
          const stop = x(startS + slot.plannedS - done.length.seconds);
          return [
            {
              key: `mark-${index}`,
              kind: "short",
              seconds: done.length.seconds,
              x: stop,
              gap: {
                x: stop,
                y: RIDE_CHART.top,
                width: round(end - stop),
                height: RIDE_CHART.bottom - RIDE_CHART.top,
              },
            },
          ];
        })
      : [];
  const every = tickMinutes(totalS / 60);
  const ticks = Array.from({ length: Math.floor(totalS / 60 / every) + 1 }, (_, index) => ({
    minutes: index * every,
    x: x(index * every * 60),
  }));
  const grid = gridWatts(topWatts);
  return { shapes, lines, marks, grid: { watts: grid, y: y(grid) }, ticks };
}
