import type { AthleteCard } from "../athlete.js";
import { daysFrom, DAYS_IN_A_WEEK, holdsDate } from "../civil-date.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import { loadAt } from "../intensity.js";
import type { PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { roomInAWeek } from "../room/week-room.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, shownOutside, type Range } from "./amounts.js";
import { growsAbove, knownLoad, staysBelow, type Answer, type RideLoad } from "./load-range.js";
import { daysLostInTheFirstWeek, type LostDays } from "./lost-days.js";
import { planFactsOf, STEPS_OF_EACH_RIDE, type PlanFacts, type WeekFacts } from "./plan-facts.js";
import { TAPER_KIND_OF } from "./race-weeks.js";
import { isBackFromTimeOff, RECENT_LOAD } from "./recent-riding.js";
import { EVENT_TYPE } from "./taper-size.js";
import { shareOfLoadThatFits, percentThatFits } from "./what-fits.js";

const RECENT_MINUTES = "the athlete's weekly minutes in the last 4 to 6 weeks";
const RIDING_ON_LOST_DAYS =
  "how much the athlete usually rides on the days that the first week loses";

interface Amount {
  readonly name: "minutes" | "load";
  readonly recent: number;
  readonly totalOf: (week: WeekFacts) => number;
  readonly partsOf: (week: WeekFacts) => readonly RideLoad[];
  readonly shareThatFits: (first: WeekFacts, next: WeekFacts) => Range;
  readonly mostPerMinute: number;
}

interface Finding {
  readonly answer: Answer | "depends-on-the-event-type" | "depends-on-the-lost-days";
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
  { name, recent, totalOf, partsOf, shareThatFits, mostPerMinute }: Amount,
  { weeks }: PlanFacts,
  { backIn, mostMinutes, mostShare }: LostDays,
  leastPercents: readonly number[],
  { quality }: Thresholds,
): Finding[] {
  const { firstWeekFrom, firstWeekUpTo } = quality;
  const [first] = weeks;
  const firstRidden = weeks.find(({ kind }) => kind !== "empty") ?? first;
  const { least, most } =
    backIn === undefined
      ? { least: 1 - Math.min(mostShare, (mostMinutes * mostPerMinute) / recent), most: 1 }
      : shareThatFits(first, backIn);
  const thatFits: RideLoad = { ownRide: null, least: recent * least, most: recent * most };
  const findingAt = (
    week: WeekFacts,
    size: "small" | "big",
    answer: Finding["answer"],
  ): Finding => ({
    answer,
    violation: {
      place: weekPlace(week.week),
      problem: `the ${name} of the first week${week === first ? "" : " with rides"} ${name === "load" ? "is" : "are"} too ${size} a share of the athlete's recent weekly ${name}`,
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
  const restsOnTheLostDays = tooSmall === "unclear" && backIn === undefined && mostShare > 0;
  const smallAnswer = restsOnTheLostDays ? "depends-on-the-lost-days" : tooSmall;
  return [
    ...(leastPercents.length === 0 ? [] : [findingAt(first, "small", smallAnswer)]),
    findingAt(firstRidden, "big", tooBig),
  ];
}

export const firstWeekFits: PlanCheck = {
  id: "first-week-fits",
  tier: "quality",
  safety: true,
  statement:
    "The first week has 85 to 110 percent of the minutes and of the load that the athlete rode in recent weeks. When one of the two is missing, the other can still show that the week does not fit, but not that it does. When days off or limits with dates take room from the first week, the first later loading week that loses no day to them shows what they took, and the 85 percent count only for the part of that week that still fits: of the minutes for the minutes, of the load for the load. A limit that no ride of the plan reaches takes nothing. When no later loading week is free of lost days, a week that is too light, and that the lost days could explain, is not measurable, because nothing shows how much the athlete usually rides on those days. A first week that already belongs to the last 7 days before the event keeps 40 percent of that, and one in the first taper step of an ultra or a stage race 65 percent. There is no lower limit when the week fills the athlete's time or holds the event.",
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
              mostPerMinute: 1,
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
              mostPerMinute: loadAt(thresholds.intensity.thresholdUpTo.value, 1),
            },
          ];
    const leastPercents = leastPercentsOfRecent(facts, athlete, thresholds);
    const lostDays = daysLostInTheFirstWeek(facts, athlete, thresholds);
    const findings = [...minutes, ...load].flatMap((amount) =>
      findingsAbout(amount, facts, lostDays, leastPercents, thresholds),
    );
    const answers = findings.map(({ answer }) => answer);
    const missing = [
      ...(minutes.length === 0 ? [RECENT_MINUTES] : []),
      ...(answers.includes("depends-on-the-event-type") ? [EVENT_TYPE] : []),
      ...(load.length === 0 ? [RECENT_LOAD] : []),
      ...(answers.includes("depends-on-the-lost-days") ? [RIDING_ON_LOST_DAYS] : []),
      ...(answers.includes("unclear") ? [STEPS_OF_EACH_RIDE] : []),
    ];
    return judged(
      findings.flatMap(({ answer, violation }) => (answer === "yes" ? [violation] : [])),
      minutes.length + load.length,
      missing.at(0) ?? null,
    );
  },
};
