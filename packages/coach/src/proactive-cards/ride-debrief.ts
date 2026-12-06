import {
  rideDebriefCardId,
  type PlanCalendarRide,
  type PlanCalendarRpcResult,
  type RideDebriefCard,
} from "@enduragent/coach-contract";
import { addCivilDays, createActivityReviewRepository } from "@enduragent/kernel/planning";
import type { CoachCards } from "../coach-timeline/cards.js";
import type { PlanCalendarEditDeps } from "../plan-calendar-edit.js";
import { isoOf } from "../plan-calendar-read.js";
import { readRideInPlan, readRides, type RideReadDeps } from "../plan-calendar-rides.js";

export interface RideDebriefDeps extends RideReadDeps {
  readonly identity: PlanCalendarEditDeps["identity"];
  readonly cards: CoachCards;
  readonly review: () => {
    synced(activityId: string, today: string): Promise<PlanCalendarRpcResult>;
    checkFile(activityId: string): Promise<PlanCalendarRpcResult>;
  };
  readonly logger?: { warn(event: string): void };
}

export interface RideDebriefs {
  posted(activityId: string): Promise<void>;
  afterSync(): Promise<void>;
  postKept(): Promise<void>;
}

function rounded(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

function intensityOf(ride: PlanCalendarRide): number | null {
  if (ride.weightedPowerW === null || ride.ftp.kind !== "known" || ride.ftp.watts <= 0) return null;
  return Math.round((ride.weightedPowerW / ride.ftp.watts) * 100) / 100;
}

export function rideDebriefCard(ride: PlanCalendarRide, verdict: string): RideDebriefCard {
  return {
    cardType: "ride-debrief",
    activityId: ride.activityId,
    title: {
      name: ride.match.kind === "confirmed" ? ride.match.name : ride.name,
      durationS: ride.durationS,
      distanceM: ride.distanceM,
    },
    facts: {
      load: rounded(ride.load),
      intensity: intensityOf(ride),
      averagePowerW: rounded(ride.averagePowerW),
      averageHeartRateBpm: rounded(ride.averageHeartRateBpm),
    },
    body: verdict,
    actions: ["open-activity-review"],
  };
}

function recent(ride: PlanCalendarRide, todayDateKey: number): boolean {
  return ride.dateKey <= todayDateKey && ride.dateKey >= addCivilDays(todayDateKey, -1);
}

function waitingForFile(result: PlanCalendarRpcResult): boolean {
  return result.status === "review" && result.review.blocked === "waiting-for-file";
}

export function createRideDebriefs(deps: RideDebriefDeps): RideDebriefs {
  const reviews = createActivityReviewRepository(deps.store);
  let running: Promise<void> = Promise.resolve();

  const posted = async (activityId: string): Promise<void> => {
    const cardId = rideDebriefCardId(activityId);
    if (await deps.cards.has(cardId)) return;
    const read = await readRideInPlan(deps, activityId);
    if (read === undefined || !recent(read.ride, deps.todayDateKey())) return;
    const verdict = (await reviews.read(activityId))?.verdict;
    if (verdict?.state !== "kept") return;
    await deps.cards.post(cardId, rideDebriefCard(read.ride, verdict.text));
  };

  const recentRides = async (today: number): Promise<PlanCalendarRide[]> => {
    const read = await readRides(deps, {
      startDateKey: addCivilDays(today, -1),
      endDateKey: today,
    });
    return [...read.rides]
      .filter((ride) => ride.match.kind !== "suggested" && recent(ride, today))
      .sort(
        (left, right) =>
          right.startEpochSeconds - left.startEpochSeconds ||
          left.activityId.localeCompare(right.activityId),
      );
  };

  const kept = async (activityId: string): Promise<boolean> =>
    (await reviews.read(activityId))?.verdict?.state === "kept";

  const keptRides = async (): Promise<void> => {
    for (const ride of await recentRides(deps.todayDateKey())) {
      if (await kept(ride.activityId)) await posted(ride.activityId);
    }
  };

  const syncedRides = async (): Promise<void> => {
    const today = deps.todayDateKey();
    for (const ride of await recentRides(today)) {
      if (await deps.cards.has(rideDebriefCardId(ride.activityId))) continue;
      if (await kept(ride.activityId)) {
        await posted(ride.activityId);
        continue;
      }
      const review = deps.review();
      const first = await review.synced(ride.activityId, isoOf(today));
      if (!waitingForFile(first)) continue;
      await review.checkFile(ride.activityId);
      await review.synced(ride.activityId, isoOf(today));
    }
  };

  return {
    posted,
    afterSync() {
      running = running
        .then(syncedRides)
        .catch(() => deps.logger?.warn("ride_debrief_not_started"));
      return running;
    },
    postKept() {
      running = running.then(keptRides).catch(() => deps.logger?.warn("ride_debrief_not_posted"));
      return running;
    },
  };
}
