import { INTENSITY_THRESHOLDS } from "./intensity.js";
import { PROMISE_THRESHOLDS } from "./promises.js";
import { QUALITY_THRESHOLDS } from "./quality.js";
import { RELATION_THRESHOLDS } from "./relations.js";
import { STRUCTURE_THRESHOLDS } from "./structure.js";

export const PROVISIONAL_THRESHOLDS = {
  intensity: INTENSITY_THRESHOLDS,
  promises: PROMISE_THRESHOLDS,
  quality: QUALITY_THRESHOLDS,
  relations: RELATION_THRESHOLDS,
  structure: STRUCTURE_THRESHOLDS,
};

export type Thresholds = Readonly<typeof PROVISIONAL_THRESHOLDS>;

export type { Threshold, ThresholdGroup, ThresholdSource } from "./threshold.js";
