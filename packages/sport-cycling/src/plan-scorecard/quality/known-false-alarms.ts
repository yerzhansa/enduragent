export interface KnownFalseAlarm {
  readonly checkIds: readonly string[];
  readonly situation: string;
  readonly reason: string;
  readonly plansInTheMergeSet: number;
}

export const KNOWN_FALSE_ALARMS: readonly KnownFalseAlarm[] = [
  {
    checkIds: ["hard-days-a-week"],
    situation: "A block week on purpose, with 4 hard days and easier weeks around it.",
    reason:
      "A block week can be good training. The check counts the hard days of each week and cannot see that this one is meant.",
    plansInTheMergeSet: 0,
  },
  {
    checkIds: ["weeks-not-copied"],
    situation:
      "The athlete has the same few hours each week, a limit on each day, and allows no hard ride.",
    reason:
      "Every ride already has the length of its day and none may get harder, so a plan that uses all the hours in 3 loading weeks repeats them.",
    plansInTheMergeSet: 3,
  },
  {
    checkIds: ["recovery-weeks-exist", "labels-match-content", "load-rises", "long-ride-grows"],
    situation: "Days off or a limit cut the last loading week before an easier week.",
    reason:
      "A week counts as easier when it is 30 percent lighter than the week before it. When limits already cut that week, the easier week looks like one more loading week.",
    plansInTheMergeSet: 8,
  },
];
