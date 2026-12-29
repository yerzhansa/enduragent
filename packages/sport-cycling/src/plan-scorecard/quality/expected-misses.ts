export interface ExpectedMiss {
  readonly fault: string;
  readonly strength: string;
  readonly checkId: string;
  readonly reason: string;
}

export const EXPECTED_MISSES: readonly ExpectedMiss[] = [
  {
    fault: "copy-week",
    strength: "1 week",
    checkId: "key-sessions-progress",
    reason: "The week that is copied had already grown, so the block still ends above its start.",
  },
  {
    fault: "jitter",
    strength: "10 percent",
    checkId: "key-sessions-progress",
    reason: "A rise of 10 percent in hard minutes is real growth by the check's own definition.",
  },
  {
    fault: "disguised-copy",
    strength: "4 x 12 minutes in place of 3 x 16",
    checkId: "weeks-not-copied",
    reason:
      "Intervals of another length are another session, also when their hard minutes are the same. Inside a block, the check for growth catches this plan. In a later block no check on copying names such a week: 56 weeks in 55 of the 2,015 merge plans, which all fail this check for other weeks.",
  },
  {
    fault: "disguised-copy",
    strength: "a third key session of 3 x 3 minutes",
    checkId: "weeks-not-copied",
    reason:
      "A week with one more key session is no copy, however short that session is. Inside a block, the check for growth catches this plan. In a later block no check on copying names such a week.",
  },
  {
    fault: "copy-first-block",
    strength: "the whole block of a plan without key sessions",
    checkId: "weeks-not-copied",
    reason:
      "The rule about work that returns in a later block is about key sessions, so weeks without one are compared only inside their block. The load at the start of the block catches this plan.",
  },
  {
    fault: "heavier-first-week",
    strength: "5 percent",
    checkId: "first-week-fits",
    reason: "The week stays below 110 percent of the athlete's recent weeks.",
  },
  {
    fault: "lighter-first-week",
    strength: "10 percent",
    checkId: "first-week-fits",
    reason: "The week stays above 85 percent of the athlete's recent weeks.",
  },
  {
    fault: "heavier-week",
    strength: "5 percent",
    checkId: "load-ramp",
    reason: "The load stays within 15 percent of the heaviest of the 4 weeks before it.",
  },
  {
    fault: "heavier-week",
    strength: "10 percent",
    checkId: "load-ramp",
    reason: "The load stays within 15 percent of the heaviest of the 4 weeks before it.",
  },
  {
    fault: "low-spell",
    strength: "one low week after an easier week",
    checkId: "load-ramp",
    reason:
      "The full weeks before the two light ones are still in the last 4 weeks, so the load is one the athlete just had.",
  },
  {
    fault: "fuller-easier-week",
    strength: "10 percent of the dip",
    checkId: "recovery-weeks-exist",
    reason: "The week is still more than 30 percent lighter than the loading week before it.",
  },
  {
    fault: "fuller-easier-week",
    strength: "25 percent of the dip",
    checkId: "recovery-weeks-exist",
    reason: "The week is still more than 30 percent lighter than the loading week before it.",
  },
  {
    fault: "deeper-easier-week",
    strength: "15 percent less",
    checkId: "recovery-week-depth",
    reason: "The week is still less than 55 percent lighter than the loading week before it.",
  },
  {
    fault: "too-many-easier-weeks",
    strength: "two in a row",
    checkId: "recovery-weeks-exist",
    reason:
      "The rule limits how many loading weeks come in a row, and no rule says how many easier weeks are too many.",
  },
  {
    fault: "hard-days-together",
    strength: "1 pair",
    checkId: "hardest-days-apart",
    reason:
      "The check reads only VO2max and anaerobic sessions. The promise hard-day-spacing catches this pair.",
  },
  {
    fault: "hard-days-together",
    strength: "2 pairs",
    checkId: "hardest-days-apart",
    reason:
      "The check reads only VO2max and anaerobic sessions. The promise hard-day-spacing catches these pairs.",
  },
  {
    fault: "more-hard-days",
    strength: "3 for a regular rider",
    checkId: "hard-days-a-week",
    reason: "Three hard days are allowed for an athlete who rides regularly.",
  },
  {
    fault: "harder-easy-rides",
    strength: "3 points",
    checkId: "easy-rides-stay-easy",
    reason: "A ride at 68 percent of FTP is still an easy ride.",
  },
  {
    fault: "harder-easy-rides",
    strength: "10 points",
    checkId: "easy-rides-stay-easy",
    reason: "A ride at 75 percent of FTP is still an easy ride, by 1 point.",
  },
  {
    fault: "easier-key-sessions",
    strength: "VO2max of one block",
    checkId: "enough-hard-work",
    reason: "The easy share of the whole plan stays below its upper edge.",
  },
  {
    fault: "easier-key-sessions",
    strength: "every key session of the last block",
    checkId: "phases-differ",
    reason:
      "The first two phases still differ, and the check does not ask for a key session in every phase.",
  },
  {
    fault: "same-hard-session",
    strength: "the middle phase",
    checkId: "phases-differ",
    reason:
      "The last phase still brings other work than the phase before it, and two neighbouring phases that differ are enough.",
  },
  {
    fault: "same-hard-session",
    strength: "the last phase",
    checkId: "phases-differ",
    reason:
      "The middle phase still brings other work than the first one, and two neighbouring phases that differ are enough.",
  },
  {
    fault: "same-hard-session",
    strength: "every phase, except one week",
    checkId: "phases-differ",
    reason:
      "One week with another kind of key session is a phase of its own, and two neighbouring phases that differ are enough.",
  },
  {
    fault: "one-kind",
    strength: "one phase",
    checkId: "hard-session-types",
    reason: "The later phases still have other kinds of key session.",
  },
  {
    fault: "one-kind",
    strength: "94 percent of FTP, then 95 percent",
    checkId: "hard-session-types",
    reason:
      "The line between sweet spot and threshold runs between 94 and 95 percent, so the check reads two kinds.",
  },
  {
    fault: "one-kind",
    strength: "94 percent of FTP, then 95 percent",
    checkId: "phases-differ",
    reason:
      "The line between sweet spot and threshold runs between 94 and 95 percent, so the check reads a new phase.",
  },
  {
    fault: "wrong-labels",
    strength: "threshold and VO2max swapped",
    checkId: "labels-match-content",
    reason: "Every week has a key session of both kinds, so either label is true.",
  },
  {
    fault: "wrong-labels",
    strength: "the last block called base",
    checkId: "labels-match-content",
    reason:
      "No rule says what a week of a base or a race preparation phase holds, so the check cannot judge those labels.",
  },
  {
    fault: "mixed-progress",
    strength: "threshold from 54 to 42 minutes",
    checkId: "key-sessions-progress",
    reason: "One key session that grows is enough, whatever the others do.",
  },
  {
    fault: "mixed-progress",
    strength: "two kinds in turn, and neither grows",
    checkId: "key-sessions-progress",
    reason:
      "The first week has sweet spot work and the last one has VO2max work of the same minutes. A higher target with no fewer minutes is growth, also when the kind changes.",
  },
  {
    fault: "longer-but-softer",
    strength: "from 16 minutes at 119 percent to 24 at 106",
    checkId: "key-sessions-progress",
    reason: "More hard minutes count as growth, also when the power falls.",
  },
  {
    fault: "lighter-week",
    strength: "3 percent",
    checkId: "load-rises",
    reason: "The week still carries more load than the week before it.",
  },
  {
    fault: "long-ride-jump",
    strength: "10 percent",
    checkId: "long-ride-jump",
    reason: "The ride is less than 15 percent longer than the longest ride so far.",
  },
  {
    fault: "long-ride-jump",
    strength: "20 percent",
    checkId: "long-ride-jump",
    reason:
      "The ride is 30 minutes longer than the longest ride so far, which is the most allowed.",
  },
  {
    fault: "smaller-taper",
    strength: "a quarter",
    checkId: "taper-cut",
    reason: "The race week is still cut by more than 40 percent.",
  },
  {
    fault: "deeper-taper",
    strength: "5 percent less",
    checkId: "taper-cut",
    reason: "The race week is still cut by less than 60 percent.",
  },
  {
    fault: "softer-taper",
    strength: "5 points lower",
    checkId: "taper-keeps-intensity",
    reason: "The session is still at the mean power of the last block, over-unders included.",
  },
  {
    fault: "earlier-taper",
    strength: "one week 10 percent lighter",
    checkId: "taper-length",
    reason: "A week counts as an easier week from 30 percent below the heaviest week.",
  },
  {
    fault: "fewer-taper-rides",
    strength: "one ride fewer",
    checkId: "taper-keeps-rides",
    reason: "One ride fewer than usual is allowed.",
  },
  {
    fault: "other-event",
    strength: "a gran fondo",
    checkId: "taper-cut",
    reason: "A century and a gran fondo have the same taper rules.",
  },
  {
    fault: "other-event",
    strength: "an ultra",
    checkId: "specific-work-late",
    reason: "What an ultra needs depends on its expected duration, and the athlete card has none.",
  },
  {
    fault: "no-tests",
    strength: "one of two",
    checkId: "tests-often-enough",
    reason: "The test that is left is 8 weeks from the start, which is the most allowed.",
  },
  {
    fault: "no-tests",
    strength: "both",
    checkId: "tests-often-enough",
    reason:
      "An estimate of fitness can take the place of a test, and the plan format cannot hold one, so the check cannot tell.",
  },
  {
    fault: "no-tests",
    strength: "both ridden easily, but still called tests",
    checkId: "tests-often-enough",
    reason: "The check trusts a ride that the plan calls a fitness test, however easy it is.",
  },
  {
    fault: "even-days",
    strength: "a quarter of the way",
    checkId: "days-not-alike",
    reason:
      "The days still differ by more than half of the mean day. A week with 5 rides or fewer can never fail this check, however alike the rides are.",
  },
  {
    fault: "empty-reasons",
    strength: "no reason in the whole plan",
    checkId: "key-sessions-say-why",
    reason:
      "The check cannot tell a plan that gives no reasons from a plan format that has no place for them.",
  },
  {
    fault: "empty-reasons",
    strength: "the same reason everywhere",
    checkId: "key-sessions-say-why",
    reason: "Two key sessions of a week may share a reason, and no week has more than two.",
  },
  {
    fault: "other-athlete",
    strength: "a similar rider",
    checkId: "first-week-fits",
    reason: "The first week is within 85 to 110 percent of this rider's recent weeks too.",
  },
  {
    fault: "other-athlete",
    strength: "a rider with half the training",
    checkId: "easy-rides-stay-easy",
    reason: "The check takes its range from the hours of the plan, not from the athlete's hours.",
  },
  {
    fault: "other-athlete",
    strength: "a rider with half the training",
    checkId: "enough-hard-work",
    reason: "The check takes its range from the hours of the plan, not from the athlete's hours.",
  },
  {
    fault: "goal-out-of-reach",
    strength: "an ultra in 12 weeks",
    checkId: "goal-in-reach",
    reason:
      "The athlete card does not say what the event asks for, so the check cannot measure it.",
  },
  {
    fault: "empty-first-taper-week",
    strength: "57 minutes",
    checkId: "taper-cut",
    reason:
      "For a century the check reads only the last 7 days. Only an ultra or a stage race has a range for the week before them.",
  },
  {
    fault: "hard-easier-weeks",
    strength: "weeks 4 and 8",
    checkId: "recovery-week-depth",
    reason: "An easier week is judged by its minutes. No rule says how much hard work it may keep.",
  },
  {
    fault: "tired-long-ride",
    strength: "every loading week",
    checkId: "hardest-days-apart",
    reason:
      "The check reads hard sessions, and a long easy ride is none. No rule asks for fresh legs on the long ride.",
  },
  {
    fault: "split-ride",
    strength: "every loading week",
    checkId: "days-not-alike",
    reason:
      "The check asks for days that differ, and a ride of 5 minutes makes them differ more. No rule asks for a shortest ride that is worth it.",
  },
  {
    fault: "senseless-reasons",
    strength: "the whole plan",
    checkId: "key-sessions-say-why",
    reason:
      "The check reads whether each key session has a reason of its own, not whether the reason is true.",
  },
  {
    fault: "long-ride-after-a-limit",
    strength: "from 90 to 240 minutes",
    checkId: "long-ride-jump",
    reason:
      "A limit cut every ride before, so the check adds back what the limit can have taken. The athlete card can name longer recent rides, but only the first week is compared with them.",
  },
  {
    fault: "phases-without-order",
    strength: "weeks 2, 5, 7 and 9",
    checkId: "phases-differ",
    reason:
      "Each change of the kind of work starts a new phase, and two neighbouring phases that differ are enough.",
  },
];
