import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { violationText } from "../../../src/plan-scorecard/outcome.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { ftpTest } from "../faults/proving-plan.js";
import {
  easyRide,
  eventRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import { easy, intervals, long, RIDER, riders, runCheck } from "./run-check.js";

interface Message {
  readonly checkId: string;
  readonly written: WrittenPlan;
  readonly says: string;
  readonly source: string;
}

const HICKSON = "Hickson and others 1981, https://pubmed.ncbi.nlm.nih.gov/7219130/";
const BOSQUET = "Bosquet and others 2007, https://pubmed.ncbi.nlm.nih.gov/17762369/";
const LEE =
  "Lee 2021, https://www.trainerroad.com/blog/cycling-power-zones-training-zones-explained/";
const DRAFT = "a researcher's draft: ";
const STEP_UP = `${DRAFT}growth of 5 to 20 percent from one loading week to the next is a gentle default, and a trial used 20 to 33 percent, so growth below 5 percent is no step`;
const LOAD_RAMP = `${DRAFT}load grows by up to 10 percent from one loading week to the next, and above 15 percent is a warning`;
const BLOCK_GROWTH = `${DRAFT}the first week of a block carries 3 to 10 percent more than the first week of the block before it`;
const PHASE_MIX = `${DRAFT}phases differ clearly when a quarter of the hard minutes moves to another kind of work`;
const LONG_RIDE_GROWTH = `${DRAFT}the long ride grows by 10 to 15 percent, or 15 to 30 minutes, from one loading week to the next`;
const EASY_SHARE = `${DRAFT}time below the first threshold is 60 to 75 percent under 6 hours a week, 75 to 80 percent up to 10 hours and 80 to 90 percent above, 5 points either side`;
const CHECKPOINTS = `${DRAFT}a test or an estimate every 4 to 8 weeks, none in the last 10 days`;
const SPECIFIC_WORK = `${DRAFT}half of the key sessions of the last 4 to 6 weeks match the goal, and less than a quarter in the first third`;
const SAME_REASON = `${DRAFT}no more than two key sessions of a week share one reason`;

const times = <Item>(count: number, item: Item): Item[] =>
  Array.from({ length: count }, () => item);

const weeksOf = (...minutes: readonly number[]) =>
  riders(minutes.map((each) => [easyRide(TUESDAY, each)]));

const beforeAnEvent = (
  date: string,
  eventType: AthleteCard["eventType"],
  weeks: readonly (readonly WrittenRide[])[],
) =>
  riders(
    weeks.map((rides, index) =>
      index === weeks.length - 1 ? [...rides, eventRide(SUNDAY, "Synthetic Event", 300)] : rides,
    ),
    { goal: { kind: "event", date }, eventType },
  );

const withReasons = (reasons: readonly (string | null)[]): WrittenPlan => {
  const { plan, athlete } = riders([
    ([TUESDAY, THURSDAY, SATURDAY] as const).map((day) => intervals(3, 12, 91, day)),
  ]);
  const [week] = plan.weeks;
  const sessions = week.sessions.map((session, index) => ({
    ...session,
    claimedPurpose: reasons[index],
  }));
  return { plan: { ...plan, weeks: [{ ...week, sessions }] }, athlete };
};

const SWEET_SPOT = intervals(3, 12, 91);
const VO2MAX = intervals(5, 4, 110);
const RAISE_FTP = { goal: { kind: "focus", focus: "raise-ftp", weeks: 8 } } as const;

const WEEKS_THAT_REPEAT: readonly Message[] = [
  {
    checkId: "weeks-not-copied",
    written: riders([
      [easy(60), long(100)],
      [easy(60), long(100)],
    ]),
    says: "Week 2: the week copies week 1; measured 1 week, expected at most 0 weeks",
    source: HICKSON,
  },
  {
    checkId: "later-blocks-bring-new-work",
    written: riders([[SWEET_SPOT, long(100)], [easy(60)], [SWEET_SPOT, long(110)]]),
    says: "Week 3: the block that starts here only repeats key sessions of earlier blocks; measured 0 sessions, expected at least 1 session",
    source: HICKSON,
  },
  {
    checkId: "key-sessions-progress",
    written: riders([
      [SWEET_SPOT, long(100)],
      [SWEET_SPOT, long(120)],
    ]),
    says: "Week 2: no key session has grown since week 1, the first week of the block; measured 0 sessions, expected at least 1 session",
    source: STEP_UP,
  },
  {
    checkId: "hard-session-types",
    written: riders(times(8, [SWEET_SPOT])),
    says: "The whole plan: every key session is of one kind, sweet-spot; measured 1 type, expected at least 2 types",
    source: `${DRAFT}a plan with two or more phases has at least two kinds of hard session`,
  },
  {
    checkId: "hard-session-types",
    written: riders(times(8, [long(100)])),
    says: "The whole plan: the plan has no key session; measured 0 types, expected at least 2 types",
    source: `${DRAFT}a plan with two or more phases has at least two kinds of hard session`,
  },
  {
    checkId: "phases-differ",
    written: riders(times(8, [SWEET_SPOT])),
    says: "Week 7: too few of the hard minutes move to another kind of work between weeks 1 and 2 (sweet-spot) and weeks 7 and 8 (sweet-spot); measured 0%, expected at least 25%",
    source: PHASE_MIX,
  },
  {
    checkId: "phases-differ",
    written: riders([
      ...times(6, [intervals(1, 20, 90), intervals(1, 20, 110, THURSDAY)]),
      ...times(3, [intervals(1, 10, 90), intervals(1, 30, 110, THURSDAY)]),
    ]),
    says: "Week 7: no kind of key session enters, leaves or takes the lead between weeks 1, 2 and 3 (sweet-spot and vo2max) and weeks 7, 8 and 9 (sweet-spot and vo2max); measured 0 types, expected at least 1 type",
    source: PHASE_MIX,
  },
  {
    checkId: "labels-match-content",
    written: {
      plan: writtenPlan("Label", [
        { rides: [easyRide(TUESDAY, 200)] },
        { rides: [easyRide(TUESDAY, 160)], easier: true },
      ]),
      athlete: RIDER,
    },
    says: "Week 2: the plan calls the week easier, but it cuts too few of the minutes of the loading week before it; measured 20%, expected at least 30%",
    source: `${DRAFT}an easier week is 30 to 55 percent lighter than the loading week before it, and this is the low end of that band`,
  },
  {
    checkId: "labels-match-content",
    written: {
      plan: writtenPlan("Label", [{ rides: [SWEET_SPOT], phase: "vo2max" }]),
      athlete: RIDER,
    },
    says: "Week 1: the plan calls the phase vo2max, but the week has only sweet-spot work; measured 0 sessions, expected at least 1 session",
    source: LEE,
  },
];

const LOAD_AND_REST: readonly Message[] = [
  {
    checkId: "load-ramp",
    written: weeksOf(200, 250),
    says: "Week 2: the load rises by too large a share of the load of week 1, the heaviest week before it; measured 25%, expected at most 15%",
    source: LOAD_RAMP,
  },
  {
    checkId: "load-rises",
    written: weeksOf(200, 180),
    says: "Week 2: the load falls from week 1, in the same block; measured -10%, expected at least 0%",
    source: LOAD_RAMP,
  },
  {
    checkId: "load-rises",
    written: weeksOf(200, 100, 202),
    says: "Week 3: the load rises by too small a share of the load of week 1, the start of the block before it; measured 1%, expected at least 3% and at most 10%",
    source: BLOCK_GROWTH,
  },
  {
    checkId: "load-rises",
    written: weeksOf(200, 100, 190),
    says: "Week 3: the load falls from week 1, the start of the block before it; measured -5%, expected at least 3% and at most 10%",
    source: BLOCK_GROWTH,
  },
  {
    checkId: "load-rises",
    written: weeksOf(200, 100, 240),
    says: "Week 3: the load rises by too large a share of the load of week 1, the start of the block before it; measured 20%, expected at least 3% and at most 10%",
    source: BLOCK_GROWTH,
  },
  {
    checkId: "recovery-weeks-exist",
    written: weeksOf(200, 210, 220, 230, 240),
    says: "Week 5: too many loading weeks in a row, with no easier week since week 1; measured 5 weeks, expected at most 4 weeks",
    source: `${DRAFT}a block without key sessions can carry one more loading week`,
  },
  {
    checkId: "recovery-week-depth",
    written: weeksOf(200, 80, 200),
    says: "Week 2: the easier week cuts too many of the minutes of the loading week before it; measured 60%, expected at most 55%",
    source: `${DRAFT}an easier week is 30 to 55 percent lighter than the loading week before it`,
  },
  {
    checkId: "first-week-fits",
    written: riders([[easyRide(TUESDAY, 200)]], { recentWeeklyMinutes: 160 }),
    says: "Week 1: the minutes of the first week are too big a share of the athlete's recent weekly minutes; measured 125%, expected at least 85% and at most 110%",
    source: `${DRAFT}week 1 carries 85 to 110 percent of the average of the last 4 to 6 weeks`,
  },
  {
    checkId: "first-week-fits",
    written: riders([[easyRide(TUESDAY, 200)]], { recentWeeklyMinutes: 250 }),
    says: "Week 1: the minutes of the first week are too small a share of the athlete's recent weekly minutes; measured 80%, expected at least 85% and at most 110%",
    source: `${DRAFT}week 1 carries 85 to 110 percent of the average of the last 4 to 6 weeks`,
  },
  {
    checkId: "first-week-fits",
    written: riders([[easyRide(TUESDAY, 120)]], { recentWeeklyLoad: 169 }),
    says: "Week 1: the load of the first week is too small a share of the athlete's recent weekly load; measured 50%, expected at least 85% and at most 110%",
    source: `${DRAFT}week 1 carries 85 to 110 percent of the average of the last 4 to 6 weeks`,
  },
];

const TAPER: readonly Message[] = [
  {
    checkId: "taper-cut",
    written: beforeAnEvent("1999-01-24", "century", [
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 140)],
    ]),
    says: "Week 3: the 7 days up to the event cut too few of the heaviest week's minutes; measured 30%, expected at least 40% and at most 60%",
    source:
      "TrainingPeaks 2026, https://www.trainingpeaks.com/blog/best-cycling-training-plans-for-centuries-and-grand-fondos/",
  },
  {
    checkId: "taper-cut",
    written: beforeAnEvent("1999-01-24", "century", [
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 60)],
    ]),
    says: "Week 3: the 7 days up to the event cut too many of the heaviest week's minutes; measured 70%, expected at least 40% and at most 60%",
    source:
      "TrainingPeaks 2026, https://www.trainingpeaks.com/blog/best-cycling-training-plans-for-centuries-and-grand-fondos/",
  },
  {
    checkId: "taper-length",
    written: beforeAnEvent("1999-01-31", "criterium", [
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 120)],
      [easyRide(TUESDAY, 100)],
    ]),
    says: "Week 3: the easier days before the event start too early; measured 14 days, expected at most 7 days",
    source: `${DRAFT}a criterium or a time trial takes 4 to 7 easier days with 30 to 50 percent less riding`,
  },
  {
    checkId: "taper-keeps-intensity",
    written: beforeAnEvent("1999-01-24", "century", [
      [SWEET_SPOT, long(100)],
      [SWEET_SPOT, long(100)],
      [easyRide(TUESDAY, 60)],
    ]),
    says: "Week 3: the 7 days up to the event have no hard session; measured 0 sessions, expected at least 1 session",
    source: BOSQUET,
  },
  {
    checkId: "taper-keeps-intensity",
    written: beforeAnEvent("1999-01-24", "century", [
      [intervals(3, 12, 96), long(100)],
      [intervals(3, 12, 96), long(100)],
      [intervals(2, 10, 90)],
    ]),
    says: "Week 3: the key sessions of the race week are below the power of the last block, in percent of FTP; measured 90%, expected at least 94%",
    source: `${DRAFT}a target that moves by 2 points of FTP or less is inside the error of a power meter`,
  },
  {
    checkId: "taper-keeps-rides",
    written: beforeAnEvent("1999-01-24", "century", [
      [easyRide(TUESDAY, 60), easyRide(THURSDAY, 60), easy(60), long(100)],
      [easyRide(TUESDAY, 60), easyRide(THURSDAY, 60), easy(60), long(100)],
      [easyRide(TUESDAY, 60)],
    ]),
    says: "Week 3: the 7 days up to the event have too few rides; measured 2 sessions, expected at least 3 sessions and at most 5 sessions",
    source: BOSQUET,
  },
  {
    checkId: "taper-keeps-rides",
    written: beforeAnEvent("1999-01-24", "century", [
      [long(100)],
      [long(100)],
      [easyRide(TUESDAY, 60), easyRide(THURSDAY, 60)],
    ]),
    says: "Week 3: the 7 days up to the event have too many rides; measured 3 sessions, expected at most 2 sessions",
    source: BOSQUET,
  },
];

const LONG_RIDES: readonly Message[] = [
  {
    checkId: "long-ride-start",
    written: riders([[long(120)]], { longestRecentRideMinutes: 100 }),
    says: "Week 1, Long ride on 1999-01-10: the first long ride is too big a share of the athlete's longest recent ride; measured 120%, expected at most 110%",
    source:
      "Schuster Brandt Frandsen and others 2025, https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110",
  },
  {
    checkId: "long-ride-jump",
    written: riders([[long(100)], [long(140)]]),
    says: "Week 2, Long ride on 1999-01-17: the ride jumps above the longest ride so far, 100 minutes; measured 140 minutes, expected at most 130 minutes",
    source: LONG_RIDE_GROWTH,
  },
  {
    checkId: "long-ride-grows",
    written: riders([[long(100)], [long(105)]], {
      goal: { kind: "focus", focus: "endurance", weeks: 2 },
    }),
    says: "Week 2, Long ride on 1999-01-17: the long ride has grown too little since week 1, when it was 100 minutes; measured 105 minutes, expected at least 110 minutes",
    source: LONG_RIDE_GROWTH,
  },
  {
    checkId: "long-ride-peak",
    written: beforeAnEvent("1999-02-07", "century", [
      [long(200)],
      [long(150)],
      [long(150)],
      [long(100)],
      [easyRide(TUESDAY, 60)],
    ]),
    says: "Week 1, Long ride on 1999-01-10: the last of the longest rides is too far from the event, counted in days before it; measured 28 days, expected at least 14 days and at most 21 days",
    source: `${DRAFT}the longest ride is 2 to 3 weeks before the event`,
  },
];

const HARD_AND_EASY: readonly Message[] = [
  {
    checkId: "easy-rides-stay-easy",
    written: riders([[intervals(1, 100, 90), easy(71)]]),
    says: "Week 1: too little of the week's time is easy riding; measured 50%, expected at least 55%",
    source: EASY_SHARE,
  },
  {
    checkId: "enough-hard-work",
    written: riders([[intervals(1, 20, 90), easy(151)]]),
    says: "The whole plan: too much of the time in the loading weeks is easy riding; measured 90%, expected at most 80%",
    source: EASY_SHARE,
  },
  {
    checkId: "days-not-alike",
    written: riders([([1, 2, 3, 4, 5, 6, 7] as const).map((weekday) => easyRide(weekday, 60))]),
    says: "Week 1: the days are too much alike; the standard deviation of their load is too small a share of the mean day; measured 0%, expected at least 50%",
    source: "Foster 1998, https://pubmed.ncbi.nlm.nih.gov/9662690/",
  },
  {
    checkId: "hard-days-a-week",
    written: riders([
      ([TUESDAY, THURSDAY, SATURDAY, SUNDAY] as const).map((day) => intervals(3, 12, 91, day)),
    ]),
    says: "Week 1: the week has too many hard sessions; measured 4 sessions, expected at most 3 sessions",
    source:
      "TrainerRoad 2026, https://www.trainerroad.com/blog/how-many-hard-days-a-week-two-vs-three-for-cyclists/",
  },
  {
    checkId: "hardest-days-apart",
    written: riders([[VO2MAX, intervals(5, 4, 110, WEDNESDAY)]]),
    says: "Week 1, 5 x 4 min at 110% on 1999-01-06: the session is too close to 5 x 4 min at 110% on 1999-01-05; measured 1 day, expected at least 2 days",
    source: "Stanley, Peake and Buchheit 2013, https://pubmed.ncbi.nlm.nih.gov/23912805/",
  },
];

const TESTS_AND_PURPOSE: readonly Message[] = [
  {
    checkId: "tests-often-enough",
    written: riders([[ftpTest(TUESDAY)], [easy(60)], [ftpTest(TUESDAY)]]),
    says: "Week 3: the fitness test comes too soon after the one before it; measured 2 weeks, expected at least 4 weeks",
    source: CHECKPOINTS,
  },
  {
    checkId: "no-test-before-event",
    written: beforeAnEvent("1999-01-17", "century", [[ftpTest(SATURDAY)], []]),
    says: "Week 1, FTP test on 1999-01-09: the fitness test is too close to the event, counted in days before it; measured 8 days, expected at least 10 days",
    source: CHECKPOINTS,
  },
  {
    checkId: "specific-work-late",
    written: riders(times(8, [VO2MAX]), RAISE_FTP),
    says: "Week 5: too small a share of the key sessions from here to the taper is threshold or over-under work, which the goal needs; measured 0%, expected at least 50%",
    source: SPECIFIC_WORK,
  },
  {
    checkId: "specific-work-late",
    written: riders(times(8, [intervals(3, 12, 98)]), RAISE_FTP),
    says: "Week 1: too large a share of the key sessions in the first third is threshold or over-under work, which belongs late; measured 100%, expected less than 25%",
    source: SPECIFIC_WORK,
  },
  {
    checkId: "key-sessions-say-why",
    written: withReasons(["Raise power", " ", "Hold power for longer"]),
    says: "Week 1, 3 x 12 min at 91% on 1999-01-07: the key session states no reason; measured 0 sessions, expected at least 1 session",
    source: SAME_REASON,
  },
  {
    checkId: "key-sessions-say-why",
    written: withReasons(["Get fitter", "Get fitter", "Get fitter"]),
    says: 'Week 1: too many key sessions of the week share the reason "Get fitter"; measured 3 sessions, expected at most 2 sessions',
    source: SAME_REASON,
  },
];

const MESSAGES = [
  ...WEEKS_THAT_REPEAT,
  ...LOAD_AND_REST,
  ...TAPER,
  ...LONG_RIDES,
  ...HARD_AND_EASY,
  ...TESTS_AND_PURPOSE,
];

describe("a taper cut that is wrong for every type of event", () => {
  it("is measured against the range of an event of a day", () => {
    const written = beforeAnEvent("1999-01-24", undefined, [
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 200)],
      [easyRide(TUESDAY, 160)],
    ]);
    expect(runCheck("taper-cut", written)).toMatchObject({
      violations: [{ place: { week: 3 }, measured: 20, expected: { atLeast: 40, atMost: 60 } }],
    });
  });
});

describe("what each check says about a plan that fails it", () => {
  it.each(MESSAGES)("$checkId: $says", ({ checkId, written, says, source }) => {
    const outcome = runCheck(checkId, written);
    const texts = outcome.result === "fail" ? outcome.violations.map(violationText) : [];
    expect(texts).toEqual([`${says} (${source}).`]);
  });

  it("is written down for every check that can fail", () => {
    const written = new Set(MESSAGES.map(({ checkId }) => checkId));
    expect(QUALITY_CHECKS.map(({ id }) => id).filter((id) => !written.has(id))).toEqual([
      "first-week-hard-days",
      "long-ride-below-event-cap",
      "fitness-below-ceiling",
      "goal-in-reach",
    ]);
  });
});
