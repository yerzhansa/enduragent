import { thresholdGroup, type ThresholdSource } from "./threshold.js";

const EASIER_WEEK: ThresholdSource = {
  kind: "researcher-draft",
  reason:
    "an easier week is 30 to 55 percent lighter than the loading week before it, and this is the low end of that band",
};

const LONG_LIGHT_RUN: ThresholdSource = {
  kind: "researcher-draft",
  reason:
    "a rest lasts one or two weeks and a taper up to three, so a longer run of light weeks is a new, lower load",
};

const TAPER_STEP: ThresholdSource = {
  kind: "researcher-draft",
  reason:
    "the first step of a taper takes away about a quarter of the riding, and loading weeks differ by less than 15 percent",
};

const LONGEST_TAPER: ThresholdSource = {
  kind: "researcher-draft",
  reason: "the longest taper, for an ultra or a stage race, takes 14 to 21 easier days",
};

const MOSTLY_OVER_UNDERS: ThresholdSource = {
  kind: "researcher-draft",
  reason: "a session is named after the work that fills more than half of its hard minutes",
};

const TRAINING_ZONES: ThresholdSource = {
  kind: "published",
  author: "Lee",
  year: 2021,
  title: "Cycling power zones: training zones explained",
  url: "https://www.trainerroad.com/blog/cycling-power-zones-training-zones-explained/",
  supports: "value",
};

const OVER_UNDERS: ThresholdSource = {
  kind: "published",
  author: "Lee",
  year: 2021,
  title: "Over-under intervals and workouts",
  url: "https://www.trainerroad.com/blog/over-under-intervals-the-science-behind-them-and-tips-for-success/",
  supports: "method",
};

export const STRUCTURE_THRESHOLDS = thresholdGroup({
  lightWeekBelowLoading: {
    value: 30,
    unit: "percent",
    source: EASIER_WEEK,
    status: "provisional",
  },
  mostLightWeeksInARow: {
    value: 3,
    unit: "weeks",
    source: LONG_LIGHT_RUN,
    status: "provisional",
  },
  taperStepFrom: {
    value: 15,
    unit: "percent",
    source: TAPER_STEP,
    status: "provisional",
  },
  taperWeeksUpTo: {
    value: 3,
    unit: "weeks",
    source: LONGEST_TAPER,
    status: "provisional",
  },
  tempoSessionUpTo: {
    value: 87,
    unit: "percent",
    source: TRAINING_ZONES,
    status: "provisional",
  },
  sweetSpotSessionUpTo: {
    value: 94,
    unit: "percent",
    source: TRAINING_ZONES,
    status: "provisional",
  },
  overUnderCrosses: {
    value: 100,
    unit: "percent",
    source: OVER_UNDERS,
    status: "provisional",
  },
  overUnderShareAbove: {
    value: 50,
    unit: "percent",
    source: MOSTLY_OVER_UNDERS,
    status: "provisional",
  },
});
