export interface RuleConflict {
  readonly checkId: string;
  readonly when: string;
  readonly reason: string;
  readonly whyNoPlanPasses: string;
}

export const RULE_CONFLICTS: readonly RuleConflict[] = [
  {
    checkId: "enough-hard-work",
    when: "The athlete allows one hard ride a week, only on a day with little time, and rides many hours on the other days.",
    reason:
      "The check asks for at least 20 percent hard time, and the one short ride cannot hold that much of a long week.",
    whyNoPlanPasses:
      "By argument: the hard ride has at most 70 minutes. The first week needs 391 minutes, 85 percent of the 460 that the athlete rode, and no loading week may be lighter after that. 70 minutes are less than 20 percent of 391.",
  },
  {
    checkId: "no-test-before-event",
    when: "The athlete wants a fitness test first, and the first day that can hold it is 7 to 9 days before the event.",
    reason:
      "The app promises the test on the first possible day up to 7 days before the event. The check wants 10 days without a test.",
    whyNoPlanPasses:
      "By argument: the promise names one day for the test, 8 days before the event, and the check fails every test on that day.",
  },
  {
    checkId: "first-week-fits",
    when: "The athlete wants a fitness test first, has one riding day in the first week, and rode more than 70 minutes a week before.",
    reason:
      "The app promises the test on the first possible day, so the test is the only ride of the week.",
    whyNoPlanPasses:
      "By argument: the promise fixes the test at 60 minutes, and the week has no other day. 60 minutes are less than 85 percent of the 144 that the athlete rode.",
  },
];
