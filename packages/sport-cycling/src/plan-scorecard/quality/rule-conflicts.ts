export interface RuleConflict {
  readonly checkId: string;
  readonly when: string;
  readonly reason: string;
}

export const RULE_CONFLICTS: readonly RuleConflict[] = [
  {
    checkId: "hard-days-a-week",
    when: "The plan has a block week on purpose, with 4 hard days and easier weeks around it.",
    reason:
      "A block week can be good training. The check counts the hard days of each week and cannot see that this one is meant.",
  },
  {
    checkId: "enough-hard-work",
    when: "The athlete allows few hard rides, or only short ones, next to many hours of easy riding.",
    reason:
      "One hard ride of an hour is an eighth of an 8-hour week. A plan that keeps the athlete's answers and uses the athlete's hours cannot reach the share the check asks for.",
  },
  {
    checkId: "long-ride-peak",
    when: "Days off or limits leave less time 14 to 21 days before the event than earlier in the plan.",
    reason:
      "The longest ride does not fit in those days, so it has to come earlier or the plan has to shorten every other long ride.",
  },
  {
    checkId: "taper-cut",
    when: "The athlete's own group rides fill most of the week.",
    reason:
      "The plan promises to keep the group rides in race week too, so the week cannot lose 40 percent of its minutes.",
  },
  {
    checkId: "taper-length",
    when: "Days off or limits keep more weeks before the event light than its taper may have.",
    reason:
      "The check measures how long the easier days last and does not ask whether the plan or the athlete made them easy.",
  },
  {
    checkId: "recovery-weeks-exist",
    when: "The athlete's own group rides fill most of the week.",
    reason:
      "The plan promises to keep the group rides in every week, so no week can be 30 percent lighter than the one before it.",
  },
  {
    checkId: "weeks-not-copied",
    when: "The athlete has the same few hours each week, a limit on each day, and allows no hard ride.",
    reason:
      "Every ride already has the length of its day and none may get harder, so a plan that uses all the hours repeats its weeks.",
  },
  {
    checkId: "no-test-before-event",
    when: "The athlete wants a fitness test first, and the first day that can hold it is 7 to 9 days before the event.",
    reason:
      "The app promises the test on the first possible day up to 7 days before the event. The check wants 10 days without a test.",
  },
  {
    checkId: "first-week-fits",
    when: "The athlete wants a fitness test first, has one riding day in the first week, and rode more than 70 minutes a week before.",
    reason:
      "The app promises the test on the first possible day, so the test is the only ride of the week. It also promises that the test takes 60 minutes, which is below 85 percent of what the athlete rode.",
  },
];
