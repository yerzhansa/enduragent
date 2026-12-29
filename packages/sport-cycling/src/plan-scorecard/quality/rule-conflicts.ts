export interface RuleConflict {
  readonly id: string;
  readonly checkId: string;
  readonly against: string;
  readonly when: string;
  readonly reason: string;
  readonly whyNoPlanPasses: string;
  readonly howOften: string;
}

export const RULE_CONFLICTS: readonly RuleConflict[] = [
  {
    id: "one-short-hard-ride",
    checkId: "enough-hard-work",
    against: "first-week-fits",
    when: "The athlete allows one hard ride a week, only on a day with very little time, and rode many hours before.",
    reason:
      "One check asks for a share of hard time, the other for a first week almost as long as before. The one short ride cannot hold that share.",
    whyNoPlanPasses:
      "The athlete rode 460 minutes a week and has 33 on the only day for a hard ride. The first week needs 391. Each later loading week has more than 70 percent of the one before it, so 4 of them average at least 247 minutes. That asks for more than 49 hard minutes a week. The hard ride has 33, and two other rides stay easy only below 8 each.",
    howOften:
      "Among the merge athletes with that much time, 8 of 1,578 have hard days that are too short for their first week if they rode 240 minutes a week before, and 11 of 1,371 if they rode 300.",
  },
  {
    id: "test-close-to-the-event",
    checkId: "no-test-before-event",
    against: "fitness-test-first",
    when: "The athlete wants a fitness test first, and the first day that can hold it is 7 to 9 days before the event.",
    reason:
      "The app promises the test on the first possible day up to 7 days before the event. The check wants 10 days without a test.",
    whyNoPlanPasses:
      "The promise names one day for the test, 9 days before the event, and the check fails every test on that day.",
    howOften: "None of the 2,015 merge athletes, 301 of whom want a test first.",
  },
  {
    id: "test-on-the-only-day",
    checkId: "first-week-fits",
    against: "fitness-test-first",
    when: "The athlete wants a fitness test first, has one riding day in the first week, and rode more than 70 minutes a week before.",
    reason:
      "The app promises the test on the first possible day, so the test is the only ride of the week.",
    whyNoPlanPasses:
      "The promise fixes the test at 60 minutes, and the week has no other day. 60 minutes are less than 85 percent of the 71 that the athlete rode.",
    howOften:
      "16 of 1,578 merge athletes if they rode 240 minutes a week before, 15 of 1,371 if they rode 300.",
  },
  {
    id: "fewer-riding-days-than-before",
    checkId: "first-week-fits",
    against: "long-ride-start",
    when: "The athlete has fewer riding days than before, so 85 percent of the recent minutes do not fit into rides of 110 percent of the longest recent ride.",
    reason:
      "One check wants a first week almost as long as before, the other wants no ride much longer than before. With fewer days only longer rides could make up the time.",
    whyNoPlanPasses:
      "The athlete rode 156 minutes a week, the longest ride had 120, and one riding day is left. The first week needs 132.6 minutes, and its only ride may have 132.",
    howOften:
      "76 of 1,578 merge athletes if they rode 240 minutes a week before with a longest ride of 120, 71 of 1,371 if they rode 300. Nearly all of them have one or two riding days in the first week.",
  },
  {
    id: "own-rides-above-recent-minutes",
    checkId: "first-week-fits",
    against: "group-rides-kept",
    when: "The athlete's own group rides alone are more than 110 percent of the minutes of recent weeks.",
    reason:
      "The app promises to keep each group ride at its length, so the plan cannot make the first week shorter.",
    whyNoPlanPasses:
      "Two group rides of 100 minutes are 200, and 110 percent of the 181 minutes that the athlete rode are 199.1.",
    howOften:
      "19 of 1,578 merge athletes if they rode 240 minutes a week before, 12 of 1,371 if they rode 300.",
  },
  {
    id: "own-easy-rides-fill-the-week",
    checkId: "enough-hard-work",
    against: "group-rides-kept",
    when: "The athlete's own easy group rides leave too few of the weekly minutes for hard work.",
    reason:
      "The app promises to keep each group ride easy and at its length, so only the minutes that are left can be hard.",
    whyNoPlanPasses:
      "Two easy group rides take 300 of the 355 weekly minutes. The other 55 can all be hard, and each group ride stays easy only below 8 hard minutes, so there are fewer than 71. A share of 20 percent asks for 71, and shorter weeks leave less.",
    howOften: "2 of the 2,015 merge athletes, with their cards as they are.",
  },
];
