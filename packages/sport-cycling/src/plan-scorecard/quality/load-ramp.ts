import type { AthleteCard } from "../athlete.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { changePercent, exceeds, shownOutside } from "./amounts.js";
import { growsAbove, knownLoad, type Answer, type RideLoad } from "./load-range.js";
import { planFactsOf, STEPS_OF_EACH_RIDE, type WeekFacts } from "./plan-facts.js";
import { isBackToRiding } from "./recent-riding.js";
import { isCutAgainst, loadsInTheRoom } from "./what-fits.js";

const LOAD_AFTER_NO_RIDES = "the load the athlete can carry after weeks without rides";

const RECENT_LOAD = "the athlete's weekly load in recent weeks";

type Verdict = "jump" | "no-jump" | { readonly missing: string };

const loadsBefore = (
  before: readonly WeekFacts[],
  reachesTheStart: boolean,
  athlete: AthleteCard,
): readonly (readonly RideLoad[])[] => {
  const loads = before.map(({ rideLoads }) => rideLoads);
  const { recentWeeklyLoad } = athlete;
  return !reachesTheStart || isBackToRiding(athlete) || recentWeeklyLoad === undefined
    ? loads
    : [...loads, knownLoad(recentWeeklyLoad)];
};

function cutsExplain(before: readonly WeekFacts[], week: WeekFacts, percent: number): Answer {
  if (!before.every(({ roomPerDay }) => isCutAgainst(roomPerDay, week))) return "no";
  const jumpsFrom = before.map(({ roomPerDay, rideLoads }) => {
    const { taken } = loadsInTheRoom(roomPerDay, week);
    return growsAbove([...rideLoads, ...taken], week.rideLoads, percent);
  });
  if (jumpsFrom.includes("no")) return "yes";
  return jumpsFrom.includes("unclear") ? "unclear" : "no";
}

const thoseThatMayBeTheHeaviest = (weeks: readonly WeekFacts[]): readonly WeekFacts[] =>
  weeks.filter(
    ({ rideLoads }) => !weeks.some((other) => growsAbove(rideLoads, other.rideLoads, 0) === "yes"),
  );

const isNoHarderPerMinute = (
  week: WeekFacts,
  before: readonly WeekFacts[],
  percent: number,
): boolean =>
  thoseThatMayBeTheHeaviest(before).every(({ rideLoads, trainingMinutes }) => {
    const timesAsLong = week.trainingMinutes / trainingMinutes;
    return growsAbove(rideLoads, week.rideLoads, (100 + percent) * timesAsLong - 100) === "no";
  });

function verdictOnCutWeeks(
  before: readonly WeekFacts[],
  week: WeekFacts,
  { recentWeeklyMinutes }: AthleteCard,
  percent: number,
): Verdict {
  const explained = cutsExplain(before, week, percent);
  if (explained === "no") return "jump";
  if (recentWeeklyMinutes === undefined) return { missing: RECENT_LOAD };
  const minutes = growsAbove(
    knownLoad(recentWeeklyMinutes),
    knownLoad(week.trainingMinutes),
    percent,
  );
  if (minutes === "yes") return "jump";
  if (explained === "unclear") return { missing: STEPS_OF_EACH_RIDE };
  return isNoHarderPerMinute(week, before, percent) ? "no-jump" : { missing: RECENT_LOAD };
}

function verdictOn(
  week: WeekFacts,
  before: readonly WeekFacts[],
  reachesTheStart: boolean,
  athlete: AthleteCard,
  percent: number,
): Verdict {
  const answers = loadsBefore(before, reachesTheStart, athlete).map((loads) =>
    growsAbove(loads, week.rideLoads, percent),
  );
  if (answers.includes("no")) return "no-jump";
  if (answers.includes("unclear")) return { missing: STEPS_OF_EACH_RIDE };
  const isLoadUnknown = athlete.recentWeeklyLoad === undefined && !isBackToRiding(athlete);
  return reachesTheStart && isLoadUnknown
    ? verdictOnCutWeeks(before, week, athlete, percent)
    : "jump";
}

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
    "A loading week carries at most 15 percent more load than the heaviest of the 4 weeks before it. A return to the load of one of those weeks is not a jump, and a week that days off or limits keep low counts as the low week it is. In the first 4 weeks of the plan the athlete's recent weekly load counts as one of the weeks before. When it is missing, and days off or limits cut every week before it by enough to explain the jump, the recent weekly minutes decide, as long as the week carries at most 15 percent more load for each minute than the heaviest week before it. Neither counts for an athlete who is starting again or comes back from weeks off.",
  run: (plan, athlete, thresholds) => {
    const { loadRampUpTo, loadRampLooksBack } = thresholds.quality;
    const { value, unit, source } = loadRampUpTo;
    const { weeks } = planFactsOf(plan, athlete, thresholds);
    const firstRidden = weeks.findIndex(({ kind }) => kind !== "empty");
    const compared = weeks.flatMap((week, index) => {
      if (week.kind !== "loading" || index === firstRidden) return [];
      const before = weeks.slice(Math.max(0, index - loadRampLooksBack.value), index);
      const reachesTheStart = index < loadRampLooksBack.value;
      const reference = referenceOf(before, loadRampLooksBack.value, athlete);
      return [
        { week, reference, verdict: verdictOn(week, before, reachesTheStart, athlete, value) },
      ];
    });
    if (compared.length === 0) return notApplicable("No loading week comes after another week.");
    const violations = compared.flatMap(({ week, reference, verdict }): Violation[] => {
      if (verdict !== "jump" || reference.load === 0) return [];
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
    const missingInputs = compared.flatMap(({ verdict }) =>
      typeof verdict === "string" ? [] : [verdict.missing],
    );
    const missing = missingInputs.includes(STEPS_OF_EACH_RIDE)
      ? STEPS_OF_EACH_RIDE
      : comesAfterNoRides
        ? LOAD_AFTER_NO_RIDES
        : (missingInputs.at(0) ?? null);
    return judged(violations, compared.length, missing);
  },
};
