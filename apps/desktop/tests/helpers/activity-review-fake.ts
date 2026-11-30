import type { PlanCalendarRide, PlanCalendarRpcResult } from "@enduragent/coach-contract";

export const reviewRideId = "a".repeat(64);

const todayDateKey = 19980719;

const reviewRide: PlanCalendarRide = {
  activityId: reviewRideId,
  intervalsActivityId: null,
  dateKey: 19980709,
  startEpochSeconds: 900_000_000,
  timezoneOffsetSeconds: 0,
  name: null,
  kind: "road",
  fromIntervals: false,
  sport: "Ride",
  durationS: 3_600,
  distanceM: 40_000,
  load: null,
  averagePowerW: null,
  weightedPowerW: null,
  powerZoneSeconds: null,
  averageHeartRateBpm: null,
  perceivedExertion: null,
  plan: null,
  match: { kind: "none" },
  otherWorkouts: [],
  ftp: { kind: "unknown" },
};

export function activityReviewReply(params: unknown): PlanCalendarRpcResult {
  const action =
    typeof params === "object" && params !== null && "action" in params ? params.action : null;
  if (action === "rides") {
    return { status: "rides", todayDateKey, rides: [reviewRide], nextWorkout: null };
  }
  if (action === "read-review") {
    return {
      status: "review",
      review: {
        activityId: reviewRideId,
        verdict: { state: "not-written" },
        replies: 0,
        blocked: "no-file",
        fileCheckedAtMs: null,
        note: null,
      },
    };
  }
  if (action === "ftp") {
    return {
      status: "ftp",
      todayDateKey,
      current: null,
      history: [],
      estimates: [],
      chart: { startDateKey: 19980101, endDateKey: todayDateKey, steps: [] },
      proposal: { kind: "none" },
      outcome: "none",
    };
  }
  throw new TypeError(`unexpected plan.calendar action ${String(action)}`);
}
