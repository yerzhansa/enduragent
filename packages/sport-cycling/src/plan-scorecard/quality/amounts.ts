import type { ExpectedRange } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";

export type Step = "up" | "down" | "same";

const ROUNDING = 1e-9;

export const reaches = (value: number, limit: number): boolean => value >= limit - ROUNDING;
export const exceeds = (value: number, limit: number): boolean => value > limit + ROUNDING;

export function changePercent(before: number, after: number): number {
  if (after === before) return 0;
  return before === 0 ? 100 : ((after - before) * 100) / before;
}

const MOST_DIGITS = 9;

const isInside = (value: number, { atLeast, atMost, below }: ExpectedRange) =>
  (atLeast === undefined || value >= atLeast) &&
  (atMost === undefined || value <= atMost) &&
  (below === undefined || value < below);

export function shownOutside(
  measured: number,
  expected: ExpectedRange,
): { readonly measured: number; readonly expected: ExpectedRange } {
  for (let digits = 1; digits <= MOST_DIGITS; digits += 1) {
    const rounded = (value: number) => Number(value.toFixed(digits));
    const range = Object.fromEntries(
      Object.entries(expected).map(([edge, value]) => [edge, rounded(value)]),
    );
    if (!isInside(rounded(measured), range))
      return { measured: rounded(measured), expected: range };
  }
  return { measured, expected };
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

export interface Range {
  readonly least: number;
  readonly most: number;
}

export const nearestIn = ({ least, most }: Range, value: number): number =>
  Math.min(most, Math.max(least, value));
