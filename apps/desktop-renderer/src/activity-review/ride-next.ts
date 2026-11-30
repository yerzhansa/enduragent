import type {
  PlanCalendarFtpProposal,
  PlanCalendarRide,
  PlanCalendarRideWorkout,
} from "@enduragent/coach-contract";
import { daysBetween } from "../calendar/dates";
import type { FtpPanelState } from "./ftp-controller";
import { raceNext, type RaceNextCase } from "./race-next";
import { newestFirst, type ActivityReviewRead } from "./rides";

const DATE_FROM_DAYS = 7;

export type RideNextCase =
  | { readonly kind: "none" }
  | { readonly kind: "ftp-test" }
  | { readonly kind: "no-plan" }
  | {
      readonly kind: "workout";
      readonly workout: PlanCalendarRideWorkout;
      readonly day: "weekday" | "date";
    }
  | RaceNextCase;

const NONE: RideNextCase = { kind: "none" };

function testWaits(proposal: PlanCalendarFtpProposal): boolean {
  return proposal.kind !== "none" && proposal.basis.kind === "planned-test";
}

export function rideNext(
  read: ActivityReviewRead,
  ride: PlanCalendarRide,
  ftp: FtpPanelState,
): RideNextCase {
  if (newestFirst(read.rides)[0]?.activityId !== ride.activityId) return NONE;
  if (ride.match.kind === "suggested" || ftp.kind === "loading") return NONE;
  if (ftp.kind === "ready" && testWaits(ftp.read.proposal)) return { kind: "ftp-test" };
  if (ride.plan === null) return { kind: "no-plan" };
  const workout = read.nextWorkout;
  if (workout === null) return raceNext(read, ride) ?? NONE;
  return {
    kind: "workout",
    workout,
    day: daysBetween(read.todayDateKey, workout.dateKey) >= DATE_FROM_DAYS ? "date" : "weekday",
  };
}
