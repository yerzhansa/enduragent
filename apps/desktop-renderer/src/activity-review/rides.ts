import type { PlanCalendarRide, PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { addDays, rowStart, type FirstDayOfWeek } from "../calendar/dates";

export type ActivityReviewRead = Extract<PlanCalendarRpcResult, { status: "rides" }>;

export const REVIEW_DAYS = 120;

export type RideOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "extra" }
  | { readonly kind: "is-this"; readonly name: string }
  | { readonly kind: "done-as-planned" }
  | { readonly kind: "done-differently" }
  | { readonly kind: "race" };

export type RideGroupLabel =
  | { readonly kind: "training-week"; readonly week: number }
  | {
      readonly kind: "earlier-plan-week";
      readonly week: number;
      readonly planName: string;
      readonly lastDateKey: number;
    }
  | { readonly kind: "week"; readonly startDateKey: number; readonly endDateKey: number };

export interface RideGroup {
  readonly key: string;
  readonly label: RideGroupLabel;
  readonly rides: readonly PlanCalendarRide[];
}

export function reviewRange(todayDateKey: number): {
  readonly startDateKey: number;
  readonly endDateKey: number;
} {
  return { startDateKey: addDays(todayDateKey, -(REVIEW_DAYS - 1)), endDateKey: todayDateKey };
}

export function rideDecides(ride: PlanCalendarRide): boolean {
  return ride.plan !== null && ride.plan.status !== "closed-read-only";
}

export function rideShowsInCalendar(ride: PlanCalendarRide): boolean {
  return ride.plan === null || ride.plan.status === "active";
}

export function rideOutcome(ride: PlanCalendarRide): RideOutcome {
  switch (ride.match.kind) {
    case "suggested":
      return { kind: "is-this", name: ride.match.name };
    case "confirmed":
      return { kind: ride.match.outcome };
    case "none":
      return (ride.plan?.trainingWeek ?? null) === null ? { kind: "none" } : { kind: "extra" };
  }
}

function groupOf(ride: PlanCalendarRide, firstDay: FirstDayOfWeek): Omit<RideGroup, "rides"> {
  const week = ride.plan?.trainingWeek ?? null;
  if (ride.plan !== null && week !== null) {
    return {
      key: `training-week-${ride.plan.planId}-${week}`,
      label:
        ride.plan.status === "active"
          ? { kind: "training-week", week }
          : {
              kind: "earlier-plan-week",
              week,
              planName: ride.plan.name,
              lastDateKey: ride.plan.lastDateKey,
            },
    };
  }
  const startDateKey = rowStart(ride.dateKey, firstDay);
  return {
    key: `week-${startDateKey}`,
    label: { kind: "week", startDateKey, endDateKey: addDays(startDateKey, 6) },
  };
}

export function newestFirst(rides: readonly PlanCalendarRide[]): PlanCalendarRide[] {
  return [...rides].sort(
    (left, right) =>
      right.dateKey - left.dateKey ||
      right.startEpochSeconds - left.startEpochSeconds ||
      left.activityId.localeCompare(right.activityId),
  );
}

export function rideGroups(read: ActivityReviewRead, firstDay: FirstDayOfWeek): RideGroup[] {
  const groups = new Map<
    string,
    { key: string; label: RideGroupLabel; rides: PlanCalendarRide[] }
  >();
  for (const ride of newestFirst(read.rides)) {
    const { key, label } = groupOf(ride, firstDay);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { key, label, rides: [ride] });
    else group.rides.push(ride);
  }
  return [...groups.values()];
}

export function selectedRide(
  read: ActivityReviewRead,
  selectedId: string | null,
): PlanCalendarRide | null {
  const first = newestFirst(read.rides)[0] ?? null;
  if (selectedId === null) return first;
  return read.rides.find((ride) => ride.activityId === selectedId) ?? first;
}
