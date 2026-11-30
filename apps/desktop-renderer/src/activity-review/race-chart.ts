import type { PlanCalendarRacePower } from "@enduragent/coach-contract";

const LABELLED_BARS = 8;
const HEADROOM = 1.15;
const PERCENT_SCALE = 100;
const PERCENT_GRID = 50;
const WATTS_GRID_STEP = 10;

export type RaceBarSpan =
  | { readonly kind: "span"; readonly from: number; readonly to: number }
  | { readonly kind: "end"; readonly from: number };

export interface RaceChartBar {
  readonly key: number;
  readonly span: RaceBarSpan;
  readonly value: number | null;
  readonly heightPercent: number | null;
  readonly labelled: boolean;
}

export interface RaceChartModel {
  readonly bars: readonly RaceChartBar[];
  readonly grid: { readonly value: number; readonly percent: number };
}

type Bar = PlanCalendarRacePower["bars"][number];

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function spanOf(bar: Bar, last: boolean, unitS: number): RaceBarSpan {
  const from = Math.round(bar.startS / unitS);
  return last ? { kind: "end", from } : { kind: "span", from, to: Math.round(bar.endS / unitS) };
}

export function raceChart(power: PlanCalendarRacePower): RaceChartModel {
  const values = power.bars.flatMap((bar) => (bar.value === null ? [] : [bar.value]));
  const highest = Math.max(1, ...values) * HEADROOM;
  const percent = power.unit === "percent-of-ftp";
  const scale = percent ? Math.max(PERCENT_SCALE, highest) : highest;
  const gridValue = percent
    ? PERCENT_GRID
    : Math.max(WATTS_GRID_STEP, Math.round(scale / 2 / WATTS_GRID_STEP) * WATTS_GRID_STEP);
  const count = power.bars.length;
  const every = Math.ceil(count / LABELLED_BARS);
  const unitS = power.bar === "hour" ? 3_600 : 60;
  return {
    grid: { value: gridValue, percent: round((gridValue / scale) * 100) },
    bars: power.bars.map((bar, index) => ({
      key: bar.startS,
      span: spanOf(bar, index === count - 1, unitS),
      value: bar.value,
      heightPercent: bar.value === null ? null : round((bar.value / scale) * 100),
      labelled: (count - 1 - index) % every === 0,
    })),
  };
}
