import type { AthleteCard } from "../athlete.js";
import { weekdayOf } from "../civil-date.js";
import { effortOf, loadOf } from "../intensity.js";
import type { PlanSession } from "../plan.js";
import { isAthletesOwn } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, sum } from "./amounts.js";

export type Answer = "yes" | "no" | "unclear";

export interface RideLoad {
  readonly sameEveryWeekAs: string | null;
  readonly least: number;
  readonly most: number;
}

function percentsOf(session: PlanSession, { intensity }: Thresholds, effort: string) {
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
  if (!estimated) return { sameEveryWeekAs: null, least: load, most: load };
  const [least, most] = percentsOf(session, thresholds, effortOf(session, thresholds)).map(
    (percent) => {
      const steps = [{ minutes: session.minutes, target: { kind: "steady", percent } as const }];
      return loadOf({ ...session, steps }, thresholds).load;
    },
  );
  const isOwn = session.date !== null && isAthletesOwn(session, athlete);
  const ride = isOwn ? `the group ride of weekday ${weekdayOf(session.date)}` : null;
  return { sameEveryWeekAs: ride, least, most };
}

export const knownLoad = (load: number): readonly RideLoad[] => [
  { sameEveryWeekAs: null, least: load, most: load },
];

function differenceFrom(
  before: readonly RideLoad[],
  after: readonly RideLoad[],
  share: number,
): { readonly least: number; readonly most: number } {
  const groups = new Set([...before, ...after].map(({ sameEveryWeekAs }) => sameEveryWeekAs));
  const ends = [...groups].map((group) => {
    const total = (rides: readonly RideLoad[], end: "least" | "most") =>
      sum(rides.filter((ride) => ride.sameEveryWeekAs === group).map((ride) => ride[end]));
    const [low, high] =
      group === null
        ? [
            total(after, "least") - share * total(before, "most"),
            total(after, "most") - share * total(before, "least"),
          ]
        : [
            total(after, "least") - share * total(before, "least"),
            total(after, "most") - share * total(before, "most"),
          ];
    return { least: Math.min(low, high), most: Math.max(low, high) };
  });
  return { least: sum(ends.map(({ least }) => least)), most: sum(ends.map(({ most }) => most)) };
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
