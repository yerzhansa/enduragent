import type { AthleteCard } from "../athlete.js";
import { weekdayOf } from "../civil-date.js";
import { effortOf, loadOf, type SessionEffort } from "../intensity.js";
import type { PlanSession } from "../plan.js";
import { isAthletesOwn } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, nearestIn, sum, type Range } from "./amounts.js";

export type Answer = "yes" | "no" | "unclear";

interface OwnRide {
  readonly weekday: number;
  readonly effort: SessionEffort;
  readonly minutes: number;
  readonly loadPerMinute: Range;
}

export interface RideLoad extends Range {
  readonly ownRide: OwnRide | null;
}

function percentsOf({ intensity }: Thresholds, effort: SessionEffort) {
  const { recoveryUpTo, enduranceUpTo, thresholdUpTo, easyRideWithoutSteps } = intensity;
  if (effort === "not-hard") return [recoveryUpTo.value, enduranceUpTo.value] as const;
  return effort === "hard"
    ? ([easyRideWithoutSteps.value, thresholdUpTo.value] as const)
    : ([recoveryUpTo.value, thresholdUpTo.value] as const);
}

export function rideLoadOf(
  session: PlanSession,
  athlete: AthleteCard,
  thresholds: Thresholds,
): RideLoad {
  const { load, estimated } = loadOf(session, thresholds);
  if (!estimated) return { ownRide: null, least: load, most: load };
  const effort = effortOf(session, thresholds);
  const [least, most] = percentsOf(thresholds, effort).map((percent) => {
    const steps = [{ minutes: 1, target: { kind: "steady", percent } as const }];
    return loadOf({ ...session, steps }, thresholds).load;
  });
  const { minutes } = session;
  const ownRide =
    session.date !== null && isAthletesOwn(session, athlete)
      ? { weekday: weekdayOf(session.date), effort, minutes, loadPerMinute: { least, most } }
      : null;
  return { ownRide, least: minutes * least, most: minutes * most };
}

export const knownLoad = (load: number): readonly RideLoad[] => [
  { ownRide: null, least: load, most: load },
];

export const partOf = ({ ownRide, least, most }: RideLoad, share: number): RideLoad => ({
  ownRide: ownRide === null ? null : { ...ownRide, minutes: ownRide.minutes * share },
  least: least * share,
  most: most * share,
});

type LoadPerMinute = (ride: OwnRide) => number;

function possibleLoadsPerMinute(rides: readonly OwnRide[]): readonly LoadPerMinute[] {
  const isHard = ({ effort }: OwnRide) => effort === "hard";
  const easy = rides.find((ride) => !isHard(ride))?.loadPerMinute;
  const hard = rides.find(isHard)?.loadPerMinute;
  if (easy === undefined || hard === undefined)
    return [({ loadPerMinute }) => loadPerMinute.least, ({ loadPerMinute }) => loadPerMinute.most];
  return [easy.least, nearestIn(easy, hard.least), easy.most].flatMap((whenEasy) =>
    [Math.max(whenEasy, hard.least), hard.most].map(
      (whenHard): LoadPerMinute =>
        (ride) =>
          isHard(ride) ? whenHard : whenEasy,
    ),
  );
}

function differenceInOneOwnRide(
  before: readonly OwnRide[],
  after: readonly OwnRide[],
  share: number,
): Range {
  const differences = possibleLoadsPerMinute([...before, ...after]).map((loadPerMinute) => {
    const loadOfAll = (rides: readonly OwnRide[]) =>
      sum(rides.map((ride) => ride.minutes * loadPerMinute(ride)));
    return loadOfAll(after) - share * loadOfAll(before);
  });
  return { least: Math.min(...differences), most: Math.max(...differences) };
}

const nameOf = ({ weekday, effort }: OwnRide) =>
  effort === "unknown" ? `${weekday}, of unknown effort` : `${weekday}`;

function differenceFrom(
  before: readonly RideLoad[],
  after: readonly RideLoad[],
  share: number,
): Range {
  const ownRidesIn = (rides: readonly RideLoad[]) => rides.flatMap(({ ownRide }) => ownRide ?? []);
  const [ownBefore, ownAfter] = [ownRidesIn(before), ownRidesIn(after)];
  const names = [...new Set([...ownBefore, ...ownAfter].map(nameOf))];
  const own = names.map((name) => {
    const isIt = (ride: OwnRide) => nameOf(ride) === name;
    return differenceInOneOwnRide(ownBefore.filter(isIt), ownAfter.filter(isIt), share);
  });
  const totalOfOthers = (rides: readonly RideLoad[], end: keyof Range) =>
    sum(rides.filter(({ ownRide }) => ownRide === null).map((ride) => ride[end]));
  const others = {
    least: totalOfOthers(after, "least") - share * totalOfOthers(before, "most"),
    most: totalOfOthers(after, "most") - share * totalOfOthers(before, "least"),
  };
  return {
    least: sum([others, ...own].map(({ least }) => least)),
    most: sum([others, ...own].map(({ most }) => most)),
  };
}

export function growsAbove(
  before: readonly RideLoad[],
  after: readonly RideLoad[],
  percent: number,
): Answer {
  const { least, most } = differenceFrom(before, after, 1 + percent / 100);
  if (exceeds(least, 0)) return "yes";
  return exceeds(most, 0) ? "unclear" : "no";
}

export function staysBelow(
  before: readonly RideLoad[],
  after: readonly RideLoad[],
  percent: number,
): Answer {
  const { least, most } = differenceFrom(before, after, 1 + percent / 100);
  if (exceeds(0, most)) return "yes";
  return exceeds(0, least) ? "unclear" : "no";
}
