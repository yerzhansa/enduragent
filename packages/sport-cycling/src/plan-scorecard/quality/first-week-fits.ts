import type { AthleteCard } from "../athlete.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, shownOutside } from "./amounts.js";
import { growsAbove, knownLoad, staysBelow, type Answer, type RideLoad } from "./load-range.js";
import { planFactsOf, STEPS_OF_HARD_RIDES, type PlanFacts, type WeekFacts } from "./plan-facts.js";
import { isCutAgainst, roomInAWeek } from "./room.js";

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

export function isBackFromTimeOff({ weeksOff, recentWeeklyMinutes }: AthleteCard): boolean {
  return (weeksOff ?? 0) > 0 || recentWeeklyMinutes === 0;
}

function mayStartLower(facts: PlanFacts, athlete: AthleteCard, thresholds: Thresholds): boolean {
  const [first] = facts.weeks;
  const next = facts.loading.find(({ week }) => week.number > first.week.number);
  const room = roomInAWeek(first.week, athlete, thresholds);
  return (
    (next !== undefined && isCutAgainst(first.week, next.week, athlete)) ||
    (room > 0 &&
      reaches(first.trainingMinutes * 100, room * thresholds.quality.atHoursLimitFrom.value))
  );
}

function findingsAbout(
  { name, recent, totalOf, partsOf }: Amount,
  { weeks }: PlanFacts,
  isLowerExcused: boolean,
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
        atLeast: firstWeekFrom.value,
        atMost: firstWeekUpTo.value,
      }),
      unit: firstWeekFrom.unit,
      source: firstWeekFrom.source,
    },
  });
  const tooSmall = staysBelow(before, partsOf(first), firstWeekFrom.value - 100);
  const tooBig = growsAbove(before, partsOf(firstRidden), firstWeekUpTo.value - 100);
  return [
    ...(isLowerExcused ? [] : [findingAt(first, "small", tooSmall)]),
    findingAt(firstRidden, "big", tooBig),
  ];
}

export const firstWeekFits: PlanCheck = {
  id: "first-week-fits",
  tier: "quality",
  safety: true,
  statement:
    "The first week has 85 to 110 percent of the minutes, and of the load when it is known, that the athlete rode in recent weeks. It may have less when days off or limits cut it, or when it already fills the athlete's time.",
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
    const isLowerExcused = mayStartLower(facts, athlete, thresholds);
    const findings = [...minutes, ...load].flatMap((amount) =>
      findingsAbout(amount, facts, isLowerExcused, thresholds),
    );
    const isUnclear = findings.some(({ answer }) => answer === "unclear");
    return judged(
      findings.flatMap(({ answer, violation }) => (answer === "yes" ? [violation] : [])),
      minutes.length + load.length,
      minutes.length === 0 ? RECENT_MINUTES : isUnclear ? STEPS_OF_HARD_RIDES : null,
    );
  },
};
