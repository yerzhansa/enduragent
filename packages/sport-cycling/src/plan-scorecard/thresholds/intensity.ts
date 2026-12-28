import { thresholdGroup, type ThresholdSource } from "./threshold.js";

const POWER_LEVELS: ThresholdSource = {
  kind: "published",
  author: "Coggan",
  year: 2016,
  title: "Power training levels",
  url: "https://www.trainingpeaks.com/learn/articles/power-training-levels/",
  supports: "value",
};

const POWER_LEVEL_MIDDLE: ThresholdSource = { ...POWER_LEVELS, supports: "method" };

const SESSION_BY_ITS_HARD_PART: ThresholdSource = {
  kind: "published",
  author: "Seiler and Kjerland",
  year: 2006,
  title: "Quantifying training intensity distribution in elite endurance athletes",
  url: "https://pubmed.ncbi.nlm.nih.gov/16430681/",
  supports: "method",
};

const TWENTY_MINUTE_TEST: ThresholdSource = {
  kind: "published",
  author: "Karsten and others",
  year: 2021,
  title:
    "Relationship between the critical power test and a 20-min functional threshold power test in cycling",
  url: "https://pubmed.ncbi.nlm.nih.gov/33551839/",
  supports: "method",
};

const VARYING_POWER: ThresholdSource = {
  kind: "published",
  author: "Coggan, Allen and McGregor",
  year: 2021,
  title: "Training and Racing with a Power Meter, excerpt on rides with changing power",
  url: "https://velo.outsideonline.com/road/road-training/normalized-power-for-cycling-explained/",
  supports: "value",
};

export const INTENSITY_THRESHOLDS = thresholdGroup({
  recoveryUpTo: { value: 55, unit: "percent", source: POWER_LEVELS, status: "provisional" },
  enduranceUpTo: { value: 75, unit: "percent", source: POWER_LEVELS, status: "provisional" },
  tempoUpTo: { value: 90, unit: "percent", source: POWER_LEVELS, status: "provisional" },
  thresholdUpTo: { value: 105, unit: "percent", source: POWER_LEVELS, status: "provisional" },
  vo2maxUpTo: { value: 120, unit: "percent", source: POWER_LEVELS, status: "provisional" },
  allOutPercent: {
    value: 105,
    unit: "percent",
    source: TWENTY_MINUTE_TEST,
    status: "provisional",
  },
  hardSessionMinutes: {
    value: 8,
    unit: "minutes",
    source: SESSION_BY_ITS_HARD_PART,
    status: "provisional",
  },
  weightedPowerExponent: {
    value: 4,
    unit: "ratio",
    source: VARYING_POWER,
    status: "provisional",
  },
  easyRideWithoutSteps: {
    value: 65,
    unit: "percent",
    source: POWER_LEVEL_MIDDLE,
    status: "provisional",
  },
  hardRideWithoutSteps: {
    value: 83,
    unit: "percent",
    source: POWER_LEVEL_MIDDLE,
    status: "provisional",
  },
  eventWithoutSteps: {
    value: 83,
    unit: "percent",
    source: POWER_LEVEL_MIDDLE,
    status: "provisional",
  },
});
