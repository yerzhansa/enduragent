import { thresholdGroup, type ThresholdSource } from "./threshold.js";

const EASIER_WEEK: ThresholdSource = {
  kind: "published",
  author: "Walsh",
  year: 2026,
  title: "Cycling deload week: how and when to back off training",
  url: "https://roadmancycling.com/blog/cycling-deload-week-recovery-guide",
  supports: "method",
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
});
