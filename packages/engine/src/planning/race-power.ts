import { PLAN_CALENDAR_RACE_BARS, type PlanCalendarRacePower } from "@enduragent/coach-contract";
import { SAMPLE_SECONDS } from "./ftp-history.js";
import type { RideSample } from "./planned-done.js";

const HOUR_S = 3_600;
const TWENTY_MINUTES_S = 1_200;
const HOURLY_FROM_S = 2 * HOUR_S;
const MAX_VALUE = 20_000;

function averagePower(samples: readonly RideSample[], startS: number, endS: number): number | null {
  let total = 0;
  let count = 0;
  for (const sample of samples) {
    if (sample.offsetS < startS || sample.offsetS >= endS || sample.power === null) continue;
    total += sample.power;
    count += 1;
  }
  return count === 0 ? null : total / count;
}

function edgesOf(endS: number, barS: number): number[] {
  const edges: number[] = [];
  for (let startS = 0; startS < endS; startS += barS) edges.push(startS);
  const last = edges.at(-1);
  if (edges.length > 1 && last !== undefined && endS - last < TWENTY_MINUTES_S) edges.pop();
  return edges;
}

export function racePower(
  samples: readonly RideSample[] | null,
  ftpWatts: number | null,
): PlanCalendarRacePower | null {
  const last = samples?.at(-1);
  if (samples === null || last === undefined || samples.every((sample) => sample.power === null)) {
    return null;
  }
  const endS = Math.max(SAMPLE_SECONDS, Math.ceil(last.offsetS + SAMPLE_SECONDS));
  const bar = endS < HOURLY_FROM_S ? "twenty-minutes" : "hour";
  const edges = edgesOf(endS, bar === "hour" ? HOUR_S : TWENTY_MINUTES_S);
  if (edges.length > PLAN_CALENDAR_RACE_BARS) return null;
  return {
    bar,
    unit: ftpWatts === null ? "watts" : "percent-of-ftp",
    bars: edges.map((startS, index) => {
      const barEndS = edges[index + 1] ?? endS;
      const watts = averagePower(samples, startS, barEndS);
      const value = watts === null ? null : ftpWatts === null ? watts : (watts / ftpWatts) * 100;
      return {
        startS,
        endS: barEndS,
        value: value === null ? null : Math.min(MAX_VALUE, Math.round(value)),
      };
    }),
  };
}
