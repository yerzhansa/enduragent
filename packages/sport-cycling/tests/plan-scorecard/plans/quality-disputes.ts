import type { KnownBreak } from "./known-breaks.js";

export const QUALITY_DISPUTES: readonly KnownBreak[] = [
  {
    plan: "Plan A",
    checkId: "hard-session-types",
    weeks: [null],
    reason:
      "The plan as it is typed in rides one kind of session, 5-minute intervals at VO2max. The group of the study it follows rode two: 4, 5 and 6 x 5 minutes at high intensity, and 3, 4 and 5 x 12 minutes at medium intensity. So the check is right about this plan, and the study does not show that one kind is enough.",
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
    reason:
      "The plan has one key session a week, with 20 to 30 hard minutes in 7.5 to 9 hours. Warm-ups and rests are not the cause: without them the easy share is still 94.7 percent.",
  },
  {
    plan: "12-week example",
    checkId: "load-rises",
    weeks: [5],
    reason:
      "Block 2 starts 15.6 percent above block 1, and the hours grow by 10.2 percent. Both key rides get harder: threshold in the place of sweet spot adds 2.8 points, and 6-minute efforts at 104 percent in the place of VO2max add 1.5. The last 1.1 points are there because 17 of the 30 extra minutes go to these two rides.",
  },
  {
    plan: "12-week example",
    checkId: "enough-hard-work",
    weeks: [null],
    reason:
      "The rule's range is for time below the first threshold. The scorecard counts all time up to 75 percent of FTP, warm-ups and rests included, and gets 80.8 percent, 0.8 points above the edge. Without the warm-ups and rests of the key sessions the share is 75.4 percent.",
  },
];
