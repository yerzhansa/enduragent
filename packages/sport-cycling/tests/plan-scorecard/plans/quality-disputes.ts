import type { KnownBreak } from "./known-breaks.js";

const NO_PLACE_FOR_ESTIMATES =
  "The plan names no test. The rule also accepts an estimate of the athlete's fitness, and the plan format has no place for one.";
const EASY_SHARE_BY_POWER =
  "The rule's range is for time below the first threshold. The scorecard counts all time up to 75 percent of FTP, warm-ups and rests included, so its share is higher.";

export const QUALITY_DISPUTES: readonly KnownBreak[] = [
  {
    plan: "Plan A",
    checkId: "hard-session-types",
    weeks: [null],
    reason:
      "The plan rides one kind of session, 5-minute intervals, and makes them harder in each block. It follows a study that saw gains, so a plan can work with one kind.",
  },
  {
    plan: "Plan A",
    checkId: "phases-differ",
    weeks: [9],
    reason:
      "The plan has one phase of 5-minute intervals that get harder. The rule is meant for plans with two or more phases.",
  },
  {
    plan: "Plan A",
    checkId: "long-ride-grows",
    weeks: [3, 7, 10],
    reason:
      "The long ride grows by 10 minutes a week, about 6 percent. The plan's author states weekly hours only, and the length of each ride was chosen when the plan was typed in.",
  },
  {
    plan: "Plan A",
    checkId: "enough-hard-work",
    weeks: [null],
    reason: `${EASY_SHARE_BY_POWER} The plan has one key session a week.`,
  },
  { plan: "Plan A", checkId: "tests-often-enough", weeks: [null], reason: NO_PLACE_FOR_ESTIMATES },
  {
    plan: "12-week example",
    checkId: "load-rises",
    weeks: [5],
    reason:
      "Block 2 starts 15.6 percent above block 1. The hours grow by 10.2 percent, and the change from sweet spot to threshold adds the rest.",
  },
  {
    plan: "12-week example",
    checkId: "enough-hard-work",
    weeks: [null],
    reason: `${EASY_SHARE_BY_POWER} The plan is 0.8 points above the edge.`,
  },
  {
    plan: "12-week example",
    checkId: "tests-often-enough",
    weeks: [12],
    reason: `The only test is in week 12. ${NO_PLACE_FOR_ESTIMATES.replace("The plan names no test. ", "")}`,
  },
];
