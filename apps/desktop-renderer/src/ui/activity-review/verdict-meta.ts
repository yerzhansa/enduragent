import type {
  PlanCalendarRide,
  PlanCalendarRideReview,
  PlanCalendarVerdictMarker,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { localTodayDateKey } from "../../calendar/dates";
import { useReviewText } from "./review-text";

export interface VerdictMetaFacts {
  readonly writtenAtMs: number;
  readonly from: "file" | "summary";
  readonly usedPlan: boolean;
  readonly usedWorkoutNote: boolean;
  readonly usedRideNote: boolean;
  readonly marker: PlanCalendarVerdictMarker;
}

export type VerdictNote = PlanCalendarRideReview["note"];

export type VerdictReason =
  | { readonly kind: "note-newer" }
  | { readonly kind: "note-unread" }
  | { readonly kind: "laps-arrived" }
  | { readonly kind: "file-arrived" }
  | { readonly kind: "matched-to"; readonly name: string }
  | { readonly kind: "matched-extra" }
  | { readonly kind: "match-pending" };

function yearOf(dateKey: number): number {
  return Math.floor(dateKey / 10_000);
}

export function verdictReason(verdict: VerdictMetaFacts, note: VerdictNote): VerdictReason | null {
  if (note !== null && note.savedAtMs > verdict.writtenAtMs) return { kind: "note-newer" };
  if (note !== null && !verdict.usedRideNote) return { kind: "note-unread" };
  const marker = verdict.marker;
  return marker.kind === "current" ? null : marker;
}

export function useVerdictMeta(): (verdict: VerdictMetaFacts, todayDateKey: number) => string {
  const { say } = usePhrasebook();
  const text = useReviewText();
  const fromFile = (verdict: VerdictMetaFacts): string => {
    if (verdict.usedWorkoutNote && verdict.usedRideNote) {
      return say("activity.review.verdict.source.filePlanNotes");
    }
    if (verdict.usedWorkoutNote) return say("activity.review.verdict.source.filePlanNoteBefore");
    if (verdict.usedPlan) {
      return verdict.usedRideNote
        ? say("activity.review.verdict.source.filePlanNote")
        : say("activity.review.verdict.source.filePlan");
    }
    return verdict.usedRideNote
      ? say("activity.review.verdict.source.fileNote")
      : say("activity.review.verdict.source.file");
  };
  const fromSummary = (verdict: VerdictMetaFacts): string => {
    if (verdict.usedWorkoutNote && verdict.usedRideNote) {
      return say("activity.review.verdict.source.summaryPlanNotes");
    }
    if (verdict.usedWorkoutNote) {
      return say("activity.review.verdict.source.summaryPlanNoteBefore");
    }
    if (verdict.usedPlan) {
      return verdict.usedRideNote
        ? say("activity.review.verdict.source.summaryPlanNote")
        : say("activity.review.verdict.source.summaryPlan");
    }
    return verdict.usedRideNote
      ? say("activity.review.verdict.source.summaryNote")
      : say("activity.review.verdict.source.summary");
  };
  return (verdict, todayDateKey) => {
    const writeDay = localTodayDateKey(new Date(verdict.writtenAtMs));
    return say("activity.review.verdict.writtenOn", {
      date: text.writtenDay(writeDay, yearOf(writeDay) !== yearOf(todayDateKey)),
      time: text.clock(verdict.writtenAtMs),
      from: verdict.from === "summary" ? fromSummary(verdict) : fromFile(verdict),
    });
  };
}

export function useVerdictReasonText(): (reason: VerdictReason, ride: PlanCalendarRide) => string {
  const { say } = usePhrasebook();
  const text = useReviewText();
  return (reason, ride) => {
    switch (reason.kind) {
      case "note-newer":
        return say("activity.review.verdict.reason.noteNewer");
      case "note-unread":
        return say("activity.review.verdict.reason.noteUnread");
      case "laps-arrived":
        return say("activity.review.verdict.reason.lapsArrived");
      case "file-arrived":
        return say("activity.review.verdict.reason.fileArrived");
      case "matched-to":
        return ride.match.kind === "confirmed"
          ? say("activity.review.verdict.reason.matchedTo", {
              weekday: text.weekday(text.isoWeekdayOf(ride.match.dateKey)),
              name: reason.name,
            })
          : say("activity.review.verdict.reason.matchChanged");
      case "matched-extra":
        return say("activity.review.verdict.reason.matchedExtra");
      case "match-pending":
        return say("activity.review.verdict.reason.matchChanged");
    }
  };
}
