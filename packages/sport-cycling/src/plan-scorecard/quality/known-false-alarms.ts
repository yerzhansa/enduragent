export interface KnownFalseAlarm {
  readonly id: string;
  readonly checkIds: readonly string[];
  readonly situation: string;
  readonly reason: string;
  readonly countedAs: string;
  readonly plansInTheMergeSet: number;
  readonly countedOn: string;
}

const COUNTED_ON = "2026-12-29";

const PLACE_FOR_A_HARD_RIDE =
  "A place for a hard ride is a day before the event with at least 8 minutes of time on which the athlete allows hard riding, outside the days next to an own hard group ride and to another place, and within the number of hard rides and of all rides that a week may have.";

export const KNOWN_FALSE_ALARMS: readonly KnownFalseAlarm[] = [
  {
    id: "block-week-on-purpose",
    checkIds: ["hard-days-a-week"],
    situation: "A block week on purpose, with 4 hard days and easier weeks around it.",
    reason:
      "A block week can be good training. The check counts the hard days of each week and cannot see that this one is meant.",
    countedAs: "Plans that fail the check.",
    plansInTheMergeSet: 0,
    countedOn: COUNTED_ON,
  },
  {
    id: "same-full-days",
    checkIds: ["weeks-not-copied"],
    situation:
      "The athlete has the same few hours each week, a limit on each day, and allows no hard ride.",
    reason:
      "Every ride already has the length of its day and none may get harder, so a plan that uses all the hours in 3 loading weeks repeats them.",
    countedAs: `Plans without a place for a hard ride in any week, in which each week that the check names fills at least 95 percent of the room of its days. ${PLACE_FOR_A_HARD_RIDE}`,
    plansInTheMergeSet: 3,
    countedOn: COUNTED_ON,
  },
  {
    id: "easier-week-after-a-cut-week",
    checkIds: ["recovery-weeks-exist", "labels-match-content", "load-rises", "long-ride-grows"],
    situation: "Days off or a limit cut the last loading week before an easier week.",
    reason:
      "A week counts as easier when it is 30 percent lighter than the week before it. When limits already cut that week, the easier week looks like one more loading week.",
    countedAs:
      "Plans that fail one of the checks and have three loading weeks, one after another when all other weeks are left out, of which the third is at least 30 percent lighter than the first. Days off or limits leave the second one too little room for all the minutes of the first.",
    plansInTheMergeSet: 10,
    countedOn: COUNTED_ON,
  },
  {
    id: "block-that-starts-below-the-last-dose",
    checkIds: ["weeks-not-copied"],
    situation:
      "A later block starts one step below the last key session of the block before it, and grows past it.",
    reason:
      "Coaches write 3 x 10, 12 and 14 minutes and then 3 x 12, 14 and 16. The first week of the second block has a key session that the athlete already did, and the check names it.",
    countedAs:
      "Plans in which the check names the first week of a later block, that block brings new work, and none of the weeks it repeats is the last loading week of a block.",
    plansInTheMergeSet: 2,
    countedOn: COUNTED_ON,
  },
  {
    id: "ultra-in-two-weeks",
    checkIds: ["taper-cut"],
    situation:
      "The event is an ultra or a stage race 14 to 20 days after the start, and the first week is the heaviest.",
    reason:
      "The taper of a long event has two steps, and the first one asks for less than the heaviest week. Here that week lies in the first step, so it would have to be lighter than itself.",
    countedAs:
      "Plans that would fail the check if their event were an ultra, with no week heavier than the first one and the event 7 to 13 days after its end.",
    plansInTheMergeSet: 2,
    countedOn: COUNTED_ON,
  },
  {
    id: "weeks-in-which-hard-riding-is-forbidden",
    checkIds: ["enough-hard-work"],
    situation: "The athlete forbids hard riding in some of the loading weeks.",
    reason:
      "The check adds up all loading weeks, so the other weeks would have to hold the hard work of these too. A plan with fewer minutes in the forbidden weeks can pass.",
    countedAs: `Plans that fail the check, have a loading week without a place for a hard ride, and would still fail it if every other loading week had as much hard time as the check for easy riding allows. ${PLACE_FOR_A_HARD_RIDE}`,
    plansInTheMergeSet: 31,
    countedOn: COUNTED_ON,
  },
  {
    id: "hard-rides-fit-only-outside-loading-weeks",
    checkIds: ["hard-session-types"],
    situation: "The loading weeks have a place for only one hard ride, or for none.",
    reason:
      "The check counts the places in easier weeks and in race week too, and then asks for two kinds of key session.",
    countedAs: `Plans that fail the check and have fewer than 2 places for a hard ride in all loading weeks together. ${PLACE_FOR_A_HARD_RIDE}`,
    plansInTheMergeSet: 11,
    countedOn: COUNTED_ON,
  },
  {
    id: "few-loading-weeks",
    checkIds: ["phases-differ", "hard-session-types"],
    situation: "Days off empty most of a long plan, and only 2 or 3 loading weeks are left.",
    reason:
      "The checks go by the length of the plan, 8 weeks or more, and not by the weeks that the athlete can ride. So few weeks have no time for two phases.",
    countedAs:
      "Plans of 8 weeks or more that fail one of the checks, with at most 3 loading weeks and at least one week without rides.",
    plansInTheMergeSet: 2,
    countedOn: COUNTED_ON,
  },
];
