import type { EvidenceSource, MeasureUnit } from "../result.js";

export type ThresholdSource = Exclude<EvidenceSource, { readonly kind: "athlete-answer" }>;

export interface Threshold {
  readonly value: number;
  readonly unit: MeasureUnit;
  readonly source: ThresholdSource;
  readonly status: "provisional";
}

export type ThresholdGroup<Name extends string> = Readonly<Record<Name, Threshold>>;

export function thresholdGroup<Name extends string>(
  entries: ThresholdGroup<Name>,
): ThresholdGroup<Name> {
  return entries;
}
