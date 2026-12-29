import type { AthleteCard } from "../athlete.js";
import { daysFrom, DAYS_IN_A_WEEK, holdsDate } from "../civil-date.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import type { PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, shownOutside, type Range } from "./amounts.js";
import { growsAbove, knownLoad, staysBelow, type Answer, type RideLoad } from "./load-range.js";
import { planFactsOf, STEPS_OF_EACH_RIDE, type PlanFacts, type WeekFacts } from "./plan-facts.js";
import { TAPER_KIND_OF } from "./race-weeks.js";
import { isBackFromTimeOff, RECENT_LOAD } from "./recent-riding.js";
import { roomInAWeek } from "./room.js";
import { EVENT_TYPE } from "./taper-size.js";
import { shareOfLoadThatFits, percentThatFits } from "./what-fits.js";

const ALL_FITS: Range = { least: 1, most: 1 };

const RECENT_MINUTES = "the athlete's weekly minutes in the last 4 to 6 weeks";

interface Amount {
  readonly name: "minutes" | "load";
  readonly recent: number;
  readonly totalOf: (week: WeekFacts) => number;
  readonly partsOf: (week: WeekFacts) => readonly RideLoad[];
  readonly shareThatFits: (first: WeekFacts, next: WeekFacts) => Range;
}

interface Finding {
  readonly answer: Answer | "depends-on-the-event-type";
  readonly violation: Violation;
}

function sharesThatTheTaperMayLeave(
  { end }: PlanWeek,
  eventDate: string | null,
  { eventType }: AthleteCard,
  { quality }: Thresholds,
): readonly number[] {
  const daysLeft = eventDate === null ? Number.POSITIVE_INFINITY : daysFrom(end, eventDate);
  if (daysLeft < DAYS_IN_A_WEEK) return [100 - quality.taperCutUpTo.value];
  if (daysLeft >= 2 * DAYS_IN_A_WEEK) return [100];
  const [whenLong, otherwise] = [100 - quality.longEventFirstCutUpTo.value, 100];
  if (eventType === undefined) return [whenLong, otherwise];
  return [TAPER_KIND_OF[eventType] === "long" ? whenLong : otherwise];
}

function leastPercentsOfRecent(
  { weeks, eventDate }: PlanFacts,
  athlete: AthleteCard,
  thresholds: Thresholds,
): readonly number[] {
  const { atHoursLimitFrom, firstWeekFrom } = thresholds.quality;
  const [first] = weeks;
  const room = roomInAWeek(first.roomPerDay, athlete);
  const isFull = reaches(first.trainingMinutes * 100, room * atHoursLimitFrom.value);
  if (room === 0 || isFull || holdsDate(first.week, eventDate)) return [];
  return sharesThatTheTaperMayLeave(first.week, eventDate, athlete, thresholds).map(
    (share) => (firstWeekFrom.value * share) / 100,
  );
}

function shareOfMinutesThatFits(first: WeekFacts, next: WeekFacts): Range {
  const share = percentThatFits(first, next) / 100;
  return { least: share, most: share };
}

function answerForEach(answers: readonly Answer[]): Finding["answer"] {
  if (answers.every((answer) => answer === answers[0])) return answers[0];
  return answers.includes("yes") ? "depends-on-the-event-type" : "unclear";
}

function findingsAbout(
  { name, recent, totalOf, partsOf, shareThatFits }: Amount,
  { weeks, loading }: PlanFacts,
  leastPercents: readonly number[],
  { quality }: Thresholds,
): Finding[] {
  const { firstWeekFrom, firstWeekUpTo } = quality;
  const [first] = weeks;
  const firstRidden = weeks.find(({ kind }) => kind !== "empty") ?? first;
  const next = loading.find(({ week }) => week.number > first.week.number);
  const { least, most } = next === undefined ? ALL_FITS : shareThatFits(first, next);
  const thatFits: RideLoad = { ownRide: null, least: recent * least, most: recent * most };
  const findingAt = (
    week: WeekFacts,
    size: "small" | "big",
    answer: Finding["answer"],
  ): Finding => ({
    answer,
    violation: {
      place: weekPlace(week.week),
      problem: `the ${name} of the first week${week === first ? "" : " with rides"} are too ${size} a share of the athlete's recent weekly ${name}`,
      ...shownOutside((totalOf(week) * 100) / recent, {
        ...(leastPercents.length === 0 ? {} : { atLeast: Math.min(...leastPercents) * least }),
        atMost: firstWeekUpTo.value,
      }),
      unit: firstWeekFrom.unit,
      source: firstWeekFrom.source,
    },
  });
  const tooBig = growsAbove(knownLoad(recent), partsOf(firstRidden), firstWeekUpTo.value - 100);
  const tooSmall = answerForEach(
    leastPercents.map((atLeast) => staysBelow([thatFits], partsOf(first), atLeast - 100)),
  );
  return [
    ...(leastPercents.length === 0 ? [] : [findingAt(first, "small", tooSmall)]),
    findingAt(firstRidden, "big", tooBig),
  ];
}

export const firstWeekFits: PlanCheck = {
  id: "first-week-fits",
  tier: "quality",
  safety: true,
  statement:
    "The first week has 85 to 110 percent of the minutes and of the load that the athlete rode in recent weeks. When one of the two is missing, the other can still show that the week does not fit, but not that it does. When days off or limits leave less room than the next loading week needs, the 85 percent count only for the part that still fits: of the minutes for the minutes, of the load for the load. A first week that already belongs to the last 7 days before the event keeps 40 percent of that, and one in the first taper step of an ultra or a stage race 65 percent. There is no lower limit when the week fills the athlete's time or holds the event.",
  run: (plan, athlete, thresholds) => {
    const { recentWeeklyMinutes, recentWeeklyLoad } = athlete;
    const facts = planFactsOf(plan, athlete, thresholds);
    if (facts.weeks.every(({ kind }) => kind === "empty"))
      return notApplicable("The plan has no rides.");
    if (isBackFromTimeOff(athlete))
      return notMeasurable("the athlete's weekly minutes before the time off");
    const minutes: Amount[] =
      recentWeeklyMinutes === undefined
        ? []
        : [
            {
              name: "minutes",
              recent: recentWeeklyMinutes,
              totalOf: (week) => week.trainingMinutes,
              partsOf: (week) => knownLoad(week.trainingMinutes),
              shareThatFits: shareOfMinutesThatFits,
            },
          ];
    const load: Amount[] =
      recentWeeklyLoad === undefined || recentWeeklyLoad === 0
        ? []
        : [
            {
              name: "load",
              recent: recentWeeklyLoad,
              totalOf: (week) => week.load,
              partsOf: (week) => week.rideLoads,
              shareThatFits: shareOfLoadThatFits,
            },
          ];
    const leastPercents = leastPercentsOfRecent(facts, athlete, thresholds);
    const findings = [...minutes, ...load].flatMap((amount) =>
      findingsAbout(amount, facts, leastPercents, thresholds),
    );
    const answers = findings.map(({ answer }) => answer);
    const missing = [
      ...(minutes.length === 0 ? [RECENT_MINUTES] : []),
      ...(answers.includes("depends-on-the-event-type") ? [EVENT_TYPE] : []),
      ...(load.length === 0 ? [RECENT_LOAD] : []),
      ...(answers.includes("unclear") ? [STEPS_OF_EACH_RIDE] : []),
    ];
    return judged(
      findings.flatMap(({ answer, violation }) => (answer === "yes" ? [violation] : [])),
      minutes.length + load.length,
      missing.at(0) ?? null,
    );
  },
};
