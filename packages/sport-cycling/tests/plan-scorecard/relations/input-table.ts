import type { CreationFocus } from "../../../src/creation-build-input.js";
import {
  noHardDaysGiveNoHardRides,
  shortDayLimitCapsEveryRide,
} from "../../../src/plan-scorecard/relations/extremes.js";
import {
  blockedDaysBecomeFree,
  climbingHasLongerEfforts,
  eventIsInThePlan,
  eventTypeChangesTraining,
  fitnessTestIsPlanned,
  flexibleRidesHaveNoDay,
  groupRideFollowsItsDay,
  hardGroupRideIsHard,
  hardRidesLeaveEasyDays,
  levelChangesTraining,
  longerGroupRideIsKept,
  longerLongestRideIsUsed,
  longerPlanHasMoreWeeks,
  longRidesLeaveShortDays,
  moreHardSessionsAreUsed,
  moreHoursGiveMoreRiding,
  moreRideDaysGiveMoreRiding,
  planStartsLater,
  recentLoadChangesTraining,
  timeOffGivesLessRiding,
  trainingChanges,
} from "../../../src/plan-scorecard/relations/must-change.js";
import {
  samePlan,
  samePlanMoved,
} from "../../../src/plan-scorecard/relations/must-not-change.js";
import {
  hardSessionsNeverFall,
  longerPlanKeepsItsLoad,
  longestRideNeverFalls,
  planNeverGetsShorter,
  regularRiderKeepsTheLoad,
  ridingTimeNeverFalls,
  trainingLoadNeverFalls,
} from "../../../src/plan-scorecard/relations/never-less.js";
import type { PairRule } from "../../../src/plan-scorecard/relations/pair-rule.js";
import { smallStepSmallChange } from "../../../src/plan-scorecard/relations/stability.js";
import {
  aWeekdayLater,
  baselineFrom,
  dateInPlan,
  eventForFocus,
  eventLaterBy,
  eventRenamed,
  everyDateLaterBy,
  firstDayAfterToday,
  flexibleWeek,
  focusFrom,
  ftpTo,
  hoursTo,
  limitOnADayWithoutRides,
  limitThatNeverBinds,
  longestRideTo,
  onARideDay,
  oneMoreRideDay,
  oneMoreWeek,
  oneTimeLimitDropped,
  onRideDays,
  otherFingerprint,
  overridden,
  reversedRideDays,
  reversedRules,
  ruleAdded,
  ruleChanged,
  secondGroupRideOnTheDay,
  startLaterBy,
  todayLaterBy,
  type Edit,
} from "./input-edits.js";

export interface NamedEdit {
  readonly name: string;
  readonly edit: Edit;
  readonly rules: readonly [PairRule, ...PairRule[]];
}

export type InputRow = {
  readonly input: string;
  readonly choices?: readonly string[];
} & (
  | { readonly edits: readonly [NamedEdit, ...NamedEdit[]] }
  | { readonly noRuleBecause: string }
);

const edit = (name: string, change: Edit, ...rules: [PairRule, ...PairRule[]]): NamedEdit => ({
  name,
  edit: change,
  rules,
});

const FOCUS_PAIRS: readonly (readonly [CreationFocus, CreationFocus])[] = [
  ["general", "raise-ftp"],
  ["general", "endurance"],
  ["general", "climbing"],
  ["raise-ftp", "endurance"],
  ["raise-ftp", "climbing"],
  ["endurance", "climbing"],
];

const [firstFocusPair, ...otherFocusPairs] = FOCUS_PAIRS.map(([from, to]) =>
  edit(`${from} to ${to}`, focusFrom(from, to), trainingChanges),
);

export const INPUT_TABLE: readonly InputRow[] = [
  {
    input: "goal.kind",
    choices: ["event", "focus"],
    edits: [edit("an event instead of a focus", eventForFocus, eventIsInThePlan)],
  },
  {
    input: "goal[event].name",
    edits: [edit("another event name", eventRenamed, samePlan)],
  },
  {
    input: "goal[event].date",
    edits: [
      edit(
        "a week later",
        eventLaterBy(7),
        planNeverGetsShorter,
        longerPlanHasMoreWeeks,
        longerPlanKeepsItsLoad,
      ),
      edit("a day later", eventLaterBy(1), smallStepSmallChange),
    ],
  },
  {
    input: "goal[focus].focus",
    choices: ["climbing", "endurance", "general", "raise-ftp"],
    edits: [
      firstFocusPair,
      ...otherFocusPairs,
      edit(
        "longer efforts for climbing",
        focusFrom("general", "climbing"),
        climbingHasLongerEfforts,
      ),
    ],
  },
  {
    input: "goal[focus].weeks",
    edits: [
      edit(
        "one more week",
        oneMoreWeek,
        planNeverGetsShorter,
        longerPlanHasMoreWeeks,
        longerPlanKeepsItsLoad,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "week.mode",
    choices: ["fixed", "flexible"],
    edits: [edit("flexible instead of fixed", flexibleWeek, flexibleRidesHaveNoDay)],
  },
  {
    input: "week.weeklyHoursLimit",
    edits: [
      edit(
        "half an hour more",
        hoursTo((hours) => hours + 0.5),
        ridingTimeNeverFalls,
        trainingLoadNeverFalls,
        smallStepSmallChange,
      ),
      edit(
        "twice the hours",
        hoursTo((hours) => hours * 2),
        ridingTimeNeverFalls,
        trainingLoadNeverFalls,
        moreHoursGiveMoreRiding,
      ),
    ],
  },
  {
    input: "week.longestWorkoutHours",
    edits: [
      edit(
        "half an hour more",
        longestRideTo((hours) => hours + 0.5),
        ridingTimeNeverFalls,
        longestRideNeverFalls,
        smallStepSmallChange,
      ),
      edit(
        "twice as long",
        longestRideTo((hours) => hours * 2),
        ridingTimeNeverFalls,
        longestRideNeverFalls,
        longerLongestRideIsUsed,
      ),
    ],
  },
  {
    input: "week[fixed].usableWeekdays",
    edits: [
      edit("the same days in another order", reversedRideDays, samePlan),
      edit(
        "one more day",
        oneMoreRideDay,
        ridingTimeNeverFalls,
        hardSessionsNeverFall,
        moreRideDaysGiveMoreRiding,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "week.baseline",
    choices: ["occasional", "regular", "starting-again"],
    edits: [
      edit(
        "regular instead of occasional",
        baselineFrom("occasional", "regular"),
        trainingChanges,
        regularRiderKeepsTheLoad,
      ),
      edit(
        "starting again instead of occasional",
        baselineFrom("occasional", "starting-again"),
        trainingChanges,
      ),
    ],
  },
  {
    input: "limits.rules",
    edits: [
      edit("the same limits in another order", reversedRules, samePlan),
      edit("a limit that never binds", limitThatNeverBinds, samePlan),
      edit("a limit on a day without rides", limitOnADayWithoutRides, samePlan),
      edit("one limit on time less", oneTimeLimitDropped, ridingTimeNeverFalls),
    ],
  },
  {
    input: "limits.rules[].kind",
    choices: [
      "date-duration",
      "fixed-ride",
      "hard-weekday",
      "max-duration",
      "no-hard-training",
      "no-training",
      "time-off",
      "weekday-duration",
      "weekday-unavailable",
    ],
    noRuleBecause: "Each kind of limit has rows of its own.",
  },
  {
    input: "limits.rules[weekday-duration].day",
    edits: [
      edit(
        "the limit on another day",
        ruleChanged(
          onRideDays((day, other) => [
            { kind: "weekday-duration", day: other, minutes: 30 },
            { kind: "weekday-duration", day, minutes: 30 },
          ]),
        ),
        longRidesLeaveShortDays,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[weekday-duration].minutes",
    edits: [
      edit(
        "30 minutes instead of 120",
        ruleChanged(
          onRideDays((day) => [
            { kind: "weekday-duration", day, minutes: 120 },
            { kind: "weekday-duration", day, minutes: 30 },
          ]),
        ),
        longRidesLeaveShortDays,
      ),
      edit(
        "five minutes more",
        ruleChanged(
          onRideDays((day) => [
            { kind: "weekday-duration", day, minutes: 60 },
            { kind: "weekday-duration", day, minutes: 65 },
          ]),
        ),
        ridingTimeNeverFalls,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[weekday-unavailable].day",
    edits: [
      edit(
        "a blocked weekday",
        ruleAdded(onARideDay((day) => ({ kind: "weekday-unavailable", day }))),
        blockedDaysBecomeFree,
        smallStepSmallChange,
      ),
      edit(
        "another blocked weekday",
        ruleChanged(
          onRideDays((day, other) => [
            { kind: "weekday-unavailable", day: other },
            { kind: "weekday-unavailable", day },
          ]),
        ),
        blockedDaysBecomeFree,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[hard-weekday].day",
    edits: [
      edit(
        "a weekday without hard rides",
        ruleAdded(onARideDay((day) => ({ kind: "hard-weekday", day }))),
        hardRidesLeaveEasyDays,
        smallStepSmallChange,
      ),
      edit(
        "another weekday without hard rides",
        ruleChanged(
          onRideDays((day, other) => [
            { kind: "hard-weekday", day: other },
            { kind: "hard-weekday", day },
          ]),
        ),
        hardRidesLeaveEasyDays,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[fixed-ride].day",
    edits: [
      edit(
        "the group ride a day later",
        ruleChanged(
          onRideDays((day) => [
            { kind: "fixed-ride", day, minutes: 60, effort: "easy" },
            { kind: "fixed-ride", day: aWeekdayLater(day), minutes: 60, effort: "easy" },
          ]),
        ),
        groupRideFollowsItsDay,
        smallStepSmallChange,
      ),
      edit(
        "a second, different group ride on the same weekday",
        secondGroupRideOnTheDay,
        trainingChanges,
      ),
    ],
  },
  {
    input: "limits.rules[fixed-ride].minutes",
    edits: [
      edit(
        "a group ride of 90 minutes instead of 30",
        ruleChanged(
          onRideDays((day) => [
            { kind: "fixed-ride", day, minutes: 30, effort: "easy" },
            { kind: "fixed-ride", day, minutes: 90, effort: "easy" },
          ]),
        ),
        longerGroupRideIsKept,
      ),
      edit(
        "five minutes more",
        ruleChanged(
          onRideDays((day) => [
            { kind: "fixed-ride", day, minutes: 60, effort: "easy" },
            { kind: "fixed-ride", day, minutes: 65, effort: "easy" },
          ]),
        ),
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[fixed-ride].effort",
    choices: ["easy", "hard"],
    edits: [
      edit(
        "a hard group ride instead of an easy one",
        ruleChanged(
          onRideDays((day) => [
            { kind: "fixed-ride", day, minutes: 60, effort: "easy" },
            { kind: "fixed-ride", day, minutes: 60, effort: "hard" },
          ]),
        ),
        hardGroupRideIsHard,
      ),
    ],
  },
  {
    input: "limits.rules[time-off].start",
    edits: [
      edit(
        "time off that starts two weeks earlier",
        ruleChanged((input) => [
          { kind: "time-off", start: dateInPlan(input, 14), end: dateInPlan(input, 15) },
          { kind: "time-off", start: dateInPlan(input), end: dateInPlan(input, 15) },
        ]),
        timeOffGivesLessRiding,
        blockedDaysBecomeFree,
      ),
      edit(
        "time off that starts a day later",
        ruleChanged((input) => [
          { kind: "time-off", start: dateInPlan(input), end: dateInPlan(input, 6) },
          { kind: "time-off", start: dateInPlan(input, 1), end: dateInPlan(input, 6) },
        ]),
        ridingTimeNeverFalls,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[time-off].end",
    edits: [
      edit(
        "time off that ends two weeks later",
        ruleChanged((input) => [
          { kind: "time-off", start: dateInPlan(input), end: dateInPlan(input, 1) },
          { kind: "time-off", start: dateInPlan(input), end: dateInPlan(input, 15) },
        ]),
        timeOffGivesLessRiding,
        blockedDaysBecomeFree,
      ),
      edit(
        "time off that ends a day later",
        ruleChanged((input) => [
          { kind: "time-off", start: dateInPlan(input), end: dateInPlan(input, 6) },
          { kind: "time-off", start: dateInPlan(input), end: dateInPlan(input, 7) },
        ]),
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[date-duration].date",
    edits: [
      edit(
        "a short day a week later",
        ruleChanged((input) => [
          { kind: "date-duration", date: dateInPlan(input), minutes: 20 },
          { kind: "date-duration", date: dateInPlan(input, 7), minutes: 20 },
        ]),
        longRidesLeaveShortDays,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[date-duration].minutes",
    edits: [
      edit(
        "20 minutes instead of 120",
        ruleChanged((input) => [
          { kind: "date-duration", date: dateInPlan(input), minutes: 120 },
          { kind: "date-duration", date: dateInPlan(input), minutes: 20 },
        ]),
        longRidesLeaveShortDays,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "limits.rules[no-hard-training|no-training].start",
    edits: [
      edit(
        "no training from two weeks earlier",
        ruleChanged((input) => [
          { kind: "no-training", start: dateInPlan(input, 14), end: dateInPlan(input, 15) },
          { kind: "no-training", start: dateInPlan(input), end: dateInPlan(input, 15) },
        ]),
        timeOffGivesLessRiding,
        blockedDaysBecomeFree,
      ),
      edit(
        "no hard training from two weeks earlier",
        ruleChanged((input) => [
          { kind: "no-hard-training", start: dateInPlan(input, 14) },
          { kind: "no-hard-training", start: dateInPlan(input) },
        ]),
        hardRidesLeaveEasyDays,
      ),
    ],
  },
  {
    input: "limits.rules[no-hard-training|no-training].end",
    edits: [
      edit(
        "no training until two weeks later",
        ruleChanged((input) => [
          { kind: "no-training", start: dateInPlan(input), end: dateInPlan(input, 1) },
          { kind: "no-training", start: dateInPlan(input), end: dateInPlan(input, 15) },
        ]),
        timeOffGivesLessRiding,
        blockedDaysBecomeFree,
      ),
      edit(
        "no hard training until two weeks later",
        ruleChanged((input) => [
          { kind: "no-hard-training", end: dateInPlan(input) },
          { kind: "no-hard-training", end: dateInPlan(input, 14) },
        ]),
        hardRidesLeaveEasyDays,
      ),
      edit(
        "no hard training on any day",
        ruleAdded(() => ({ kind: "no-hard-training" })),
        noHardDaysGiveNoHardRides,
      ),
    ],
  },
  {
    input: "limits.rules[max-duration].start",
    edits: [
      edit(
        "short rides from two weeks earlier",
        ruleChanged((input) => [
          { kind: "max-duration", minutes: 30, start: dateInPlan(input, 14) },
          { kind: "max-duration", minutes: 30, start: dateInPlan(input) },
        ]),
        longRidesLeaveShortDays,
      ),
    ],
  },
  {
    input: "limits.rules[max-duration].end",
    edits: [
      edit(
        "short rides until two weeks later",
        ruleChanged((input) => [
          { kind: "max-duration", minutes: 30, end: dateInPlan(input) },
          { kind: "max-duration", minutes: 30, end: dateInPlan(input, 14) },
        ]),
        longRidesLeaveShortDays,
      ),
    ],
  },
  {
    input: "limits.rules[max-duration].minutes",
    edits: [
      edit(
        "at most 30 minutes on every day",
        ruleAdded(() => ({ kind: "max-duration", minutes: 30 })),
        shortDayLimitCapsEveryRide,
      ),
      edit(
        "five minutes more",
        ruleChanged(() => [
          { kind: "max-duration", minutes: 60 },
          { kind: "max-duration", minutes: 65 },
        ]),
        ridingTimeNeverFalls,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "overrides.start",
    edits: [
      edit("a week later", startLaterBy(7), planStartsLater),
      edit("a day later", startLaterBy(1), planStartsLater, smallStepSmallChange),
    ],
  },
  {
    input: "overrides.ftp.kind",
    choices: ["by-feel", "eftp", "intervals-ftp", "test-first", "typed"],
    edits: [
      edit(
        "a fitness test first",
        overridden({ ftp: { kind: "by-feel" } }, { ftp: { kind: "test-first" } }, [
          "by feel",
          "a test first",
        ]),
        fitnessTestIsPlanned,
      ),
      edit(
        "by feel instead of a typed FTP",
        overridden({ ftp: { kind: "typed", watts: 200 } }, { ftp: { kind: "by-feel" } }, [
          "a typed FTP",
          "by feel",
        ]),
        samePlan,
      ),
      edit(
        "the FTP of the ride service instead of an estimate",
        overridden({ ftp: { kind: "eftp", watts: 200 } }, { ftp: { kind: "intervals-ftp" } }, [
          "an estimate",
          "the ride service",
        ]),
        samePlan,
      ),
    ],
  },
  {
    input: "overrides.ftp[eftp|typed].watts",
    edits: [
      edit(
        "300 W instead of 200 W",
        overridden(
          { ftp: { kind: "typed", watts: 200 } },
          { ftp: { kind: "typed", watts: 300 } },
          ["200 W", "300 W"],
        ),
        samePlan,
      ),
    ],
  },
  {
    input: "overrides.maxHardSessionsPerWeek",
    choices: ["1", "2", "3"],
    edits: [
      edit(
        "two instead of one",
        overridden({ maxHardSessionsPerWeek: 1 }, { maxHardSessionsPerWeek: 2 }, ["1", "2"]),
        hardSessionsNeverFall,
        moreHardSessionsAreUsed,
        smallStepSmallChange,
      ),
      edit(
        "three instead of two",
        overridden({ maxHardSessionsPerWeek: 2 }, { maxHardSessionsPerWeek: 3 }, ["2", "3"]),
        hardSessionsNeverFall,
        moreHardSessionsAreUsed,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "today",
    edits: [
      edit("every date four weeks later", everyDateLaterBy(28), samePlanMoved),
      edit("a week later", todayLaterBy(7), planStartsLater),
      edit("a day later", todayLaterBy(1), smallStepSmallChange),
    ],
  },
  {
    input: "ftp",
    edits: [
      edit(
        "50 W more",
        ftpTo((watts) => watts + 50),
        samePlan,
      ),
      edit(
        "no known FTP",
        ftpTo(() => null),
        samePlan,
      ),
    ],
  },
  {
    input: "firstDay",
    edits: [
      edit(
        "weeks that start a day later",
        firstDayAfterToday,
        planStartsLater,
        smallStepSmallChange,
      ),
    ],
  },
  {
    input: "fingerprintSource",
    edits: [edit("another ride history", otherFingerprint, samePlan)],
  },
];

export const INPUTS_THE_BUILDER_LACKS: readonly {
  readonly input: string;
  readonly rule: PairRule;
}[] = [
  { input: "event type", rule: eventTypeChangesTraining },
  { input: "recent training load", rule: recentLoadChangesTraining },
  { input: "level", rule: levelChangesTraining },
];
