import { thresholdGroup, type ThresholdSource } from "./threshold.js";

const draft = (reason: string): ThresholdSource => ({ kind: "researcher-draft", reason });

export const RELATION_THRESHOLDS = thresholdGroup({
  leastReaction: {
    value: 5,
    unit: "percent",
    source: draft(
      "a changed answer must show in the plan, as in metamorphic testing (Chen and others 2018, https://doi.org/10.1145/3143561), and 5 percent is our own guess at the least change that counts as a reaction",
    ),
    status: "provisional",
  },
  longRideUpTo: {
    value: 50,
    unit: "percent",
    source: draft(
      "one ride of more than half of the weekly hours leaves too little for the other rides, and half is our own guess, so a longer limit asks for nothing more",
    ),
    status: "provisional",
  },
  leastTrainingChange: {
    value: 0.05,
    unit: "ratio",
    source: draft(
      "a changed answer must show in the plan, as in metamorphic testing (Chen and others 2018, https://doi.org/10.1145/3143561), and a distance of 0.05 is our own guess at the least change that counts as a reaction",
    ),
    status: "provisional",
  },
  largestSmallStep: {
    value: 0.25,
    unit: "ratio",
    source: draft(
      "a plan should stay close to the old one when little changed (Fox and others 2006, https://aaai.org/papers/icaps-06-022-plan-stability-replanning-versus-plan-repair/), and a quarter is our own guess at the most that still counts as a small change",
    ),
    status: "provisional",
  },
  farOverNear: {
    value: 2,
    unit: "ratio",
    source: draft(
      "a generator is judged by how far its results spread (Smith and Whitehead 2010, https://www.pcgworkshop.com/archive/smith2010analyzing.pdf), and twice the distance of near twins is our own guess at the least for athletes who differ in everything",
    ),
    status: "provisional",
  },
});
