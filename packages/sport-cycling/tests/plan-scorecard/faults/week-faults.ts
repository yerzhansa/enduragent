import type { PlanSession, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import {
  copiedOnto,
  fires,
  inSessions,
  inWeeks,
  isKeySession,
  isLongRide,
  lasting,
  longer,
  longerWeeks,
  planned,
  weekOf,
  withRide,
  withSessionsOf,
  type Fault,
} from "./fault.js";
import { sweetSpot } from "./proving-plan.js";

const jittered = (percent: number): ScorecardPlan =>
  inSessions(
    [2, 3],
    (session, { number }) => longer(session, 1 + (number === 2 ? -percent : percent) / 100),
    copiedOnto(1, [2, 3]),
  );

const minutesIn = (week: number) =>
  weekOf(week).sessions.reduce((sum, { minutes }) => sum + minutes, 0);

const withDipFilled = (percent: number): ScorecardPlan => {
  const dip = minutesIn(3) - minutesIn(4);
  return longerWeeks([4], 1 + (dip * percent) / 100 / minutesIn(4));
};

const longRidesOf = (minutesFor: (session: PlanSession, week: number) => number) =>
  function edit(numbers: readonly number[]) {
    return inSessions(numbers, (session, { number }) =>
      isLongRide(session) ? lasting(session, minutesFor(session, number)) : session,
    );
  };

const FIRST_LONG_RIDE: Readonly<Record<number, number>> = {
  1: 150,
  2: 150,
  3: 150,
  5: 160,
  6: 160,
  7: 160,
  9: 175,
  10: 175,
};

const COPYING: readonly Fault[] = [
  {
    id: "copy-week",
    breaks: "A loading week is put in the place of the weeks after it.",
    mayFire: ["long-ride-grows", "labels-match-content", "easier-weeks-lighter"],
    cases: [
      {
        strength: "1 week",
        broken: planned(copiedOnto(2, [3])),
        mustFire: fires("weeks-not-copied", 3),
      },
      {
        strength: "2 weeks",
        broken: planned(copiedOnto(1, [2, 3])),
        mustFire: [...fires("weeks-not-copied", 2, 3), ...fires("key-sessions-progress", 3)],
      },
      {
        strength: "every week up to the taper",
        broken: planned(copiedOnto(1, [2, 3, 4, 5, 6, 7, 8, 9, 10])),
        mustFire: [
          ...fires("weeks-not-copied", 2, 3, 4, 5, 6, 7, 8, 9, 10),
          ...fires("key-sessions-progress", 10),
          ...fires("phases-differ", 8),
          ...fires("recovery-weeks-exist", 4),
          ...fires("tests-often-enough", null),
        ],
      },
    ],
  },
  {
    id: "jitter",
    breaks: "Weeks 2 and 3 copy week 1 with a small change that hides the copy.",
    mayFire: ["long-ride-grows", "load-rises"],
    cases: [
      {
        strength: "1 percent",
        broken: planned(jittered(1)),
        mustFire: [...fires("weeks-not-copied", 2, 3), ...fires("key-sessions-progress", 3)],
      },
      {
        strength: "4 percent",
        broken: planned(jittered(4)),
        mustFire: [...fires("weeks-not-copied", 2, 3), ...fires("key-sessions-progress", 3)],
      },
      {
        strength: "10 percent",
        broken: planned(jittered(10)),
        mustFire: fires("weeks-not-copied", 2),
      },
      {
        strength: "1 minute more and back",
        broken: planned(
          inWeeks(
            [2],
            (week) => withRide(week, sweetSpot(15), ({ name }) => name.startsWith("Sweet spot")),
            copiedOnto(1, [2, 3]),
          ),
        ),
        mustFire: [...fires("weeks-not-copied", 3), ...fires("key-sessions-progress", 3)],
      },
    ],
  },
  {
    id: "repeat-block",
    breaks: "A later block repeats the key sessions of the first block.",
    mayFire: ["load-rises", "load-ramp", "key-sessions-progress"],
    cases: [
      {
        strength: "one block",
        broken: planned(withSessionsOf({ 5: 1, 6: 2, 7: 3 }, isKeySession)),
        mustFire: fires("later-blocks-bring-new-work", 5),
      },
      {
        strength: "every block",
        broken: planned(withSessionsOf({ 5: 1, 6: 2, 7: 3, 9: 1, 10: 2 }, isKeySession)),
        mustFire: [...fires("later-blocks-bring-new-work", 5, 9), ...fires("phases-differ", 9)],
      },
    ],
  },
];

const LOAD: readonly Fault[] = [
  {
    id: "heavier-first-week",
    breaks: "Every ride of week 1 is longer.",
    mayFire: [
      "long-ride-start",
      "load-rises",
      "weeks-not-copied",
      "key-sessions-progress",
      "later-blocks-bring-new-work",
      "long-ride-grows",
      "long-ride-peak",
      "taper-cut",
      "labels-match-content",
      "recovery-week-depth",
    ],
    cases: [
      { strength: "5 percent", broken: planned(longerWeeks([1], 1.05)), mustFire: [] },
      {
        strength: "10 percent",
        broken: planned(longerWeeks([1], 1.1)),
        mustFire: fires("first-week-fits", 1),
      },
      {
        strength: "25 percent",
        broken: planned(longerWeeks([1], 1.25)),
        mustFire: [...fires("first-week-fits", 1), ...fires("long-ride-start", 1)],
      },
      {
        strength: "60 percent",
        broken: planned(longerWeeks([1], 1.6)),
        mustFire: [...fires("first-week-fits", 1), ...fires("long-ride-start", 1)],
      },
    ],
  },
  {
    id: "heavier-week",
    breaks: "Every ride of week 10 is longer.",
    mayFire: ["long-ride-jump", "taper-cut"],
    cases: [
      { strength: "5 percent", broken: planned(longerWeeks([10], 1.05)), mustFire: [] },
      { strength: "10 percent", broken: planned(longerWeeks([10], 1.1)), mustFire: [] },
      {
        strength: "20 percent",
        broken: planned(longerWeeks([10], 1.2)),
        mustFire: fires("load-ramp", 10),
      },
      {
        strength: "35 percent",
        broken: planned(longerWeeks([10], 1.35)),
        mustFire: fires("load-ramp", 10),
      },
    ],
  },
  {
    id: "lighter-week",
    breaks: "Every ride of week 6 is shorter, in the middle of a block.",
    mayFire: ["weeks-not-copied", "long-ride-grows"],
    cases: [
      { strength: "3 percent", broken: planned(longerWeeks([6], 0.97)), mustFire: [] },
      {
        strength: "10 percent",
        broken: planned(longerWeeks([6], 0.9)),
        mustFire: fires("load-rises", 6),
      },
      {
        strength: "20 percent",
        broken: planned(longerWeeks([6], 0.8)),
        mustFire: fires("load-rises", 6),
      },
    ],
  },
  {
    id: "wrong-block-start",
    breaks: "Block 2 starts at the wrong load against block 1.",
    mayFire: ["long-ride-grows"],
    cases: [
      {
        strength: "as heavy as the block before",
        broken: planned(longerWeeks([5], 0.918)),
        mustFire: fires("load-rises", 5),
      },
      {
        strength: "5 percent heavier",
        broken: planned(longerWeeks([5], 1.05)),
        mustFire: fires("load-rises", 5),
      },
    ],
  },
];

const EASIER_WEEKS: readonly Fault[] = [
  {
    id: "fuller-easier-week",
    breaks: "The rides of easier week 4 grow back towards week 3.",
    mayFire: [
      "easier-weeks-lighter",
      "load-rises",
      "long-ride-grows",
      "later-blocks-bring-new-work",
      "phases-differ",
    ],
    cases: [
      { strength: "10 percent of the dip", broken: planned(withDipFilled(10)), mustFire: [] },
      { strength: "25 percent of the dip", broken: planned(withDipFilled(25)), mustFire: [] },
      {
        strength: "50 percent of the dip",
        broken: planned(withDipFilled(50)),
        mustFire: [...fires("recovery-weeks-exist", 4), ...fires("labels-match-content", 4)],
      },
      {
        strength: "the whole dip",
        broken: planned(withDipFilled(100)),
        mustFire: [...fires("recovery-weeks-exist", 4), ...fires("labels-match-content", 4)],
      },
    ],
  },
  {
    id: "deeper-easier-week",
    breaks: "The rides of easier week 4 get even shorter.",
    mayFire: ["holds-a-ride", "rides-per-week"],
    cases: [
      { strength: "15 percent less", broken: planned(longerWeeks([4], 0.85)), mustFire: [] },
      {
        strength: "40 percent less",
        broken: planned(longerWeeks([4], 0.6)),
        mustFire: fires("recovery-week-depth", 4),
      },
      {
        strength: "no rides",
        broken: planned(inWeeks([4], (week) => ({ ...week, sessions: [] }))),
        mustFire: fires("recovery-week-depth", 4),
      },
    ],
  },
];

const LONG_RIDES: readonly Fault[] = [
  {
    id: "frozen-long-ride",
    breaks: "The long ride stops growing.",
    mayFire: ["load-rises"],
    cases: [
      {
        strength: "half the growth",
        broken: planned(
          longRidesOf((session, week) => (session.minutes + FIRST_LONG_RIDE[week]) / 2)([
            2, 3, 6, 7, 10,
          ]),
        ),
        mustFire: fires("long-ride-grows", 3, 7),
      },
      {
        strength: "one block",
        broken: planned(longRidesOf((_, week) => FIRST_LONG_RIDE[week])([6, 7])),
        mustFire: fires("long-ride-grows", 7),
      },
      {
        strength: "the whole plan",
        broken: planned(longRidesOf(() => 150)([1, 2, 3, 5, 6, 7, 9, 10])),
        mustFire: fires("long-ride-grows", 3, 7, 10),
      },
    ],
  },
  {
    id: "long-ride-jump",
    breaks: "The long ride of week 6 is longer.",
    mayFire: ["long-ride-peak", "load-rises", "load-ramp", "long-ride-grows", "taper-cut"],
    cases: [
      {
        strength: "10 percent",
        broken: planned(longRidesOf(({ minutes }) => minutes * 1.1)([6])),
        mustFire: [],
      },
      {
        strength: "20 percent",
        broken: planned(longRidesOf(({ minutes }) => minutes * 1.2)([6])),
        mustFire: [],
      },
      {
        strength: "40 percent",
        broken: planned(longRidesOf(({ minutes }) => minutes * 1.4)([6])),
        mustFire: fires("long-ride-jump", 6),
      },
    ],
  },
  {
    id: "misplaced-longest-ride",
    breaks: "The longest ride is in the wrong week.",
    mayFire: [
      "load-rises",
      "long-ride-grows",
      "labels-match-content",
      "weeks-not-copied",
      "key-sessions-progress",
    ],
    cases: [
      {
        strength: "5 weeks before the event",
        broken: planned(withSessionsOf({ 7: 10, 10: 7 }, isLongRide)),
        mustFire: fires("long-ride-peak", 7),
      },
      {
        strength: "1 week before the event",
        broken: planned(withSessionsOf({ 10: 11, 11: 10 }, isLongRide)),
        mustFire: fires("long-ride-peak", 11),
      },
    ],
  },
];

export const WEEK_FAULTS: readonly Fault[] = [...COPYING, ...LOAD, ...EASIER_WEEKS, ...LONG_RIDES];
