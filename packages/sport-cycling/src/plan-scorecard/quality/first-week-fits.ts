import type { AthleteCard } from "../athlete.js";
import { daysFrom, DAYS_IN_A_WEEK, holdsDate } from "../civil-date.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import type { PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, shownOutside } from "./amounts.js";
import { growsAbove, knownLoad, staysBelow, type Answer, type RideLoad } from "./load-range.js";
import { planFactsOf, STEPS_OF_EACH_RIDE, type PlanFacts, type WeekFacts } from "./plan-facts.js";
import { TAPER_KIND_OF } from "./race-weeks.js";
import { isBackFromTimeOff } from "./recent-riding.js";
import { roomInAWeek } from "./room.js";
import { percentThatFits } from "./what-fits.js";

const RECENT_MINUTES = "the athlete's weekly minutes in the last 4 to 6 weeks";

interface Amount {
  readonly name: "minutes" | "load";
  readonly recent: number;
  readonly totalOf: (week: WeekFacts) => number;
  readonly partsOf: (week: WeekFacts) => readonly RideLoad[];
}

interface Finding {
  readonly answer: Answer;
  readonly violation: Violation;
}

function shareLeftByTheTaper(
  { end }: PlanWeek,
  eventDate: string | null,
  { eventType }: AthleteCard,
  { quality }: Thresholds,
): number {
  if (eventDate === null) return 100;
  const daysLeft = daysFrom(end, eventDate);
  if (daysLeft < DAYS_IN_A_WEEK) return 100 - quality.taperCutUpTo.value;
  const mayBeLong = eventType === undefined || TAPER_KIND_OF[eventType] === "long";
  return mayBeLong && daysLeft < 2 * DAYS_IN_A_WEEK
    ? 100 - quality.longEventFirstCutUpTo.value
    : 100;
}

function leastPercentOfRecent(
  { weeks, loading, eventDate }: PlanFacts,
  athlete: AthleteCard,
  thresholds: Thresholds,
): number | null {
  const { atHoursLimitFrom, firstWeekFrom } = thresholds.quality;
  const [first] = weeks;
  const room = roomInAWeek(first.roomPerDay, athlete);
  const isFull = reaches(first.trainingMinutes * 100, room * atHoursLimitFrom.value);
  if (room === 0 || isFull || holdsDate(first.week, eventDate)) return null;
  const next = loading.find(({ week }) => week.number > first.week.number);
  const fits = next === undefined ? 100 : percentThatFits(first.roomPerDay, next);
  const beforeTheEvent = shareLeftByTheTaper(first.week, eventDate, athlete, thresholds);
  return (firstWeekFrom.value * fits * beforeTheEvent) / 100 ** 2;
}

function findingsAbout(
  { name, recent, totalOf, partsOf }: Amount,
  { weeks }: PlanFacts,
  atLeast: number | null,
  { quality }: Thresholds,
): Finding[] {
  const { firstWeekFrom, firstWeekUpTo } = quality;
  const [first] = weeks;
  const firstRidden = weeks.find(({ kind }) => kind !== "empty") ?? first;
  const before = knownLoad(recent);
  const findingAt = (week: WeekFacts, size: "small" | "big", answer: Answer): Finding => ({
    answer,
    violation: {
      place: weekPlace(week.week),
      problem: `the ${name} of the first week${week === first ? "" : " with rides"} are too ${size} a share of the athlete's recent weekly ${name}`,
      ...shownOutside((totalOf(week) * 100) / recent, {
        ...(atLeast === null ? {} : { atLeast }),
        atMost: firstWeekUpTo.value,
      }),
      unit: firstWeekFrom.unit,
      source: firstWeekFrom.source,
    },
  });
  const tooBig = growsAbove(before, partsOf(firstRidden), firstWeekUpTo.value - 100);
  return [
    ...(atLeast === null
      ? []
      : [findingAt(first, "small", staysBelow(before, partsOf(first), atLeast - 100))]),
    findingAt(firstRidden, "big", tooBig),
  ];
}

export const firstWeekFits: PlanCheck = {
  id: "first-week-fits",
  tier: "quality",
  safety: true,
  statement:
    "The first week has 85 to 110 percent of the minutes, and of the load when it is known, that the athlete rode in recent weeks. When days off or limits leave less room than the next loading week needs, the 85 percent count only for the part that still fits. A first week that already belongs to the last 7 days before the event keeps 40 percent of that, and one in the first taper step of an ultra or a stage race 65 percent. There is no lower limit when the week fills the athlete's time or holds the event.",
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
            },
          ];
    const atLeast = leastPercentOfRecent(facts, athlete, thresholds);
    const findings = [...minutes, ...load].flatMap((amount) =>
      findingsAbout(amount, facts, atLeast, thresholds),
    );
    const isUnclear = findings.some(({ answer }) => answer === "unclear");
    return judged(
      findings.flatMap(({ answer, violation }) => (answer === "yes" ? [violation] : [])),
      minutes.length + load.length,
      minutes.length === 0 ? RECENT_MINUTES : isUnclear ? STEPS_OF_EACH_RIDE : null,
    );
  },
};
