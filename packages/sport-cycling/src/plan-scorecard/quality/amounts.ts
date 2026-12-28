import type { Thresholds } from "../thresholds/index.js";

export type Step = "up" | "down" | "same";

const ROUNDING = 1e-9;

export const reaches = (value: number, limit: number): boolean => value >= limit - ROUNDING;
export const exceeds = (value: number, limit: number): boolean => value > limit + ROUNDING;

export function changePercent(before: number, after: number): number {
  if (after === before) return 0;
  return before === 0 ? 100 : ((after - before) * 100) / before;
}

export function shownPercent(value: number): number {
  return Math.round(value * 10) / 10;
}

export function stepBetween(before: number, after: number, { quality }: Thresholds): Step {
  const change = changePercent(before, after);
  if (change !== 0 && reaches(change, quality.stepUpFrom.value)) return "up";
  return exceeds(-change, quality.stepDownAbove.value) ? "down" : "same";
}

export function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function weekList(numbers: readonly number[]): string {
  const unique = [...new Set(numbers)];
  if (unique.length === 1) return `week ${unique[0]}`;
  return `weeks ${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}
