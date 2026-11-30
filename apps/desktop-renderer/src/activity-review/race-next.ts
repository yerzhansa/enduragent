import type { PlanCalendarRide } from "@enduragent/coach-contract";
import { newestFirst, type ActivityReviewRead } from "./rides";

export interface RaceNextCase {
  readonly kind: "race";
  readonly name: string;
  readonly dateKey: number;
  readonly day: "today" | "date";
}

export function raceNext(read: ActivityReviewRead, ride: PlanCalendarRide): RaceNextCase | null {
  if (newestFirst(read.rides)[0]?.activityId !== ride.activityId) return null;
  const match = ride.match;
  if (match.kind !== "confirmed" || match.race !== "goal" || read.nextWorkout !== null) {
    return null;
  }
  return {
    kind: "race",
    name: match.name,
    dateKey: ride.dateKey,
    day: ride.dateKey >= read.todayDateKey ? "today" : "date",
  };
}
