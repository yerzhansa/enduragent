import { thresholdGroup, type ThresholdSource } from "./threshold.js";

const CHANGE_ONE_INPUT: ThresholdSource = {
  kind: "published",
  author: "Chen and others",
  year: 2018,
  title: "Metamorphic testing: a review of challenges and opportunities",
  url: "https://doi.org/10.1145/3143561",
  supports: "method",
};

const PLAN_STABILITY: ThresholdSource = {
  kind: "published",
  author: "Fox, Gerevini, Long and Serina",
  year: 2006,
  title: "Plan stability: replanning versus plan repair",
  url: "https://aaai.org/papers/icaps-06-022-plan-stability-replanning-versus-plan-repair/",
  supports: "method",
};

const EXPRESSIVE_RANGE: ThresholdSource = {
  kind: "published",
  author: "Smith and Whitehead",
  year: 2010,
  title: "Analyzing the expressive range of a level generator",
  url: "https://www.pcgworkshop.com/archive/smith2010analyzing.pdf",
  supports: "method",
};

export const RELATION_THRESHOLDS = thresholdGroup({
  leastReaction: {
    value: 5,
    unit: "percent",
    source: CHANGE_ONE_INPUT,
    status: "provisional",
  },
  leastTrainingChange: {
    value: 0.05,
    unit: "ratio",
    source: CHANGE_ONE_INPUT,
    status: "provisional",
  },
  largestSmallStep: {
    value: 0.25,
    unit: "ratio",
    source: PLAN_STABILITY,
    status: "provisional",
  },
  farOverNear: {
    value: 2,
    unit: "ratio",
    source: EXPRESSIVE_RANGE,
    status: "provisional",
  },
});
