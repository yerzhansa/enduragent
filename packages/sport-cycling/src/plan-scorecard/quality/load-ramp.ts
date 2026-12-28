import type { AthleteCard } from "../athlete.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { changePercent, exceeds, shownOutside } from "./amounts.js";
import { growsAbove, knownLoad, type Answer } from "./load-range.js";
import { planFactsOf, STEPS_OF_EACH_RIDE, type WeekFacts } from "./plan-facts.js";
import { isBackToRiding } from "./recent-riding.js";
import { isCutAgainst, loadsInTheRoom } from "./what-fits.js";

const LOAD_AFTER_NO_RIDES = "the load the athlete can carry after weeks without rides";

const RECENT_LOAD = "the athlete's weekly load in recent weeks";

function growsAboveRecentWeeks(
  week: WeekFacts,
  athlete: AthleteCard,
  percent: number,
): Answer | null {
  if (isBackToRiding(athlete)) return null;
  const { recentWeeklyLoad, recentWeeklyMinutes } = athlete;
  if (recentWeeklyLoad !== undefined)
    return growsAbove(knownLoad(recentWeeklyLoad), week.rideLoads, percent);
  if (recentWeeklyMinutes === undefined) return null;
  return growsAbove(knownLoad(recentWeeklyMinutes), knownLoad(week.trainingMinutes), percent);
}

const cutsExplain = (before: readonly WeekFacts[], week: WeekFacts, percent: number) =>
  before.every((each) => isCutAgainst(each.roomPerDay, week)) &&
  before.some((each) => {
    const { taken } = loadsInTheRoom(each.roomPerDay, week);
    return growsAbove([...each.rideLoads, ...taken], week.rideLoads, percent) !== "yes";
  });

interface Reference {
  readonly name: string;
  readonly load: number;
}

function referenceOf(
  before: readonly WeekFacts[],
  looksBack: number,
  athlete: AthleteCard,
): Reference {
  const heaviest = before.reduce((most, each) => (exceeds(each.load, most.load) ? each : most));
  const recent =
    before.length < looksBack && !isBackToRiding(athlete) ? athlete.recentWeeklyLoad : 0;
  if (exceeds(recent ?? 0, heaviest.load))
    return {
      name: "the athlete's recent weekly load, which is above every week before it",
      load: recent ?? 0,
    };
  const place = before.length < looksBack ? "week" : `of the ${looksBack} weeks`;
  return {
    name: `the load of week ${heaviest.week.number}, the heaviest ${place} before it`,
    load: heaviest.load,
  };
}

export const loadRamp: PlanCheck = {
  id: "load-ramp",
  tier: "quality",
  safety: true,
  statement:
    "A loading week carries at most 15 percent more load than the heaviest of the 4 weeks before it. A return to the load of one of those weeks is not a jump, and a week that days off or limits keep low counts as the low week it is. In the first 4 weeks of the plan the athlete's recent weekly load counts as one of the weeks before, or the recent weekly minutes when the load is missing.",
  run: (plan, athlete, thresholds) => {
    const { loadRampUpTo, loadRampLooksBack } = thresholds.quality;
    const { value, unit, source } = loadRampUpTo;
    const { weeks } = planFactsOf(plan, athlete, thresholds);
    const firstRidden = weeks.findIndex(({ kind }) => kind !== "empty");
    const compared = weeks.flatMap((week, index) => {
      if (week.kind !== "loading" || index === firstRidden) return [];
      const before = weeks.slice(Math.max(0, index - loadRampLooksBack.value), index);
      const reachesTheStart = index < loadRampLooksBack.value;
      const recent = reachesTheStart ? growsAboveRecentWeeks(week, athlete, value) : null;
      const answers = [
        ...before.map((each) => growsAbove(each.rideLoads, week.rideLoads, value)),
        ...(recent === null ? [] : [recent]),
      ];
      const isJump = answers.every((answer) => answer === "yes");
      const mayBeExplained =
        isJump &&
        reachesTheStart &&
        recent === null &&
        !isBackToRiding(athlete) &&
        cutsExplain(before, week, value);
      return [
        {
          week,
          reference: referenceOf(before, loadRampLooksBack.value, athlete),
          jumps: isJump && !mayBeExplained,
          mayBeExplained,
          isUnclear: !isJump && !answers.includes("no"),
        },
      ];
    });
    if (compared.length === 0) return notApplicable("No loading week comes after another week.");
    const violations = compared.flatMap(({ week, reference, jumps }): Violation[] => {
      if (!jumps || reference.load === 0) return [];
      return [
        {
          place: weekPlace(week.week),
          problem: `the load rises by too large a share of ${reference.name}`,
          ...shownOutside(changePercent(reference.load, week.load), { atMost: value }),
          unit,
          source,
        },
      ];
    });
    const comesAfterNoRides = compared.some(({ reference }) => reference.load === 0);
    const missing = compared.some(({ isUnclear }) => isUnclear)
      ? STEPS_OF_EACH_RIDE
      : comesAfterNoRides
        ? LOAD_AFTER_NO_RIDES
        : compared.some(({ mayBeExplained }) => mayBeExplained)
          ? RECENT_LOAD
          : null;
    return judged(violations, compared.length, missing);
  },
};
