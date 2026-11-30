import type {
  PlanCalendarVerdictMarker,
  PlanCalendarVerdictTrigger,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { localTodayDateKey } from "../../calendar/dates";
import { useReviewText } from "./review-text";

export interface VerdictMetaFacts {
  readonly writtenAtMs: number;
  readonly trigger: PlanCalendarVerdictTrigger;
  readonly from: "file" | "summary";
  readonly usedPlan: boolean;
  readonly usedWorkoutNote: boolean;
  readonly usedRideNote: boolean;
  readonly marker: PlanCalendarVerdictMarker;
}

export interface VerdictDays {
  readonly rideDateKey: number;
  readonly todayDateKey: number;
}

function yearOf(dateKey: number): number {
  return Math.floor(dateKey / 10_000);
}

export function useVerdictMeta(): (
  verdict: VerdictMetaFacts,
  replies: number,
  days: VerdictDays,
) => string {
  const { say } = usePhrasebook();
  const text = useReviewText();
  const before = (marker: PlanCalendarVerdictMarker): string | null => {
    switch (marker.kind) {
      case "matched-to":
        return say("activity.review.verdict.before.workout", { name: marker.name });
      case "matched-extra":
        return say("activity.review.verdict.before.extra");
      case "match-pending":
        return say("activity.review.verdict.before.pending");
      case "current":
      case "laps-arrived":
      case "file-arrived":
        return null;
    }
  };
  const fromFile = (verdict: VerdictMetaFacts): string => {
    if (verdict.usedWorkoutNote && verdict.usedRideNote) {
      return say("activity.review.verdict.from.fileBoth");
    }
    if (verdict.usedWorkoutNote) return say("activity.review.verdict.from.fileBefore");
    if (verdict.usedRideNote) return say("activity.review.verdict.from.fileAfter");
    return say("activity.review.verdict.from.file");
  };
  const fromSummary = (verdict: VerdictMetaFacts): string => {
    if (verdict.usedWorkoutNote && verdict.usedRideNote) {
      return say("activity.review.verdict.from.summaryBoth");
    }
    if (verdict.usedWorkoutNote) return say("activity.review.verdict.from.summaryBefore");
    if (verdict.usedRideNote) return say("activity.review.verdict.from.summaryAfter");
    return say("activity.review.verdict.from.summary");
  };
  const writtenSameDay = (verdict: VerdictMetaFacts, replies: number, time: string): string => {
    const from = verdict.from === "summary" ? fromSummary(verdict) : fromFile(verdict);
    switch (verdict.trigger) {
      case "matched":
        return say("activity.review.verdict.written.matched", { time, from });
      case "opened":
        return replies <= 1
          ? say("activity.review.verdict.written.firstOpen", { time, from })
          : say("activity.review.verdict.written.opened", { time, from });
      case "reopened":
        return say("activity.review.verdict.written.opened", { time, from });
      case "arrived":
        return say("activity.review.verdict.written.arrived", { time, from });
      case "asked":
        return say("activity.review.verdict.written.asked", { time, from });
    }
  };
  const writtenOn = (
    verdict: VerdictMetaFacts,
    replies: number,
    when: { readonly date: string; readonly time: string },
  ): string => {
    const values = {
      ...when,
      from: verdict.from === "summary" ? fromSummary(verdict) : fromFile(verdict),
    };
    switch (verdict.trigger) {
      case "matched":
        return say("activity.review.verdict.written.matchedOn", values);
      case "opened":
        return replies <= 1
          ? say("activity.review.verdict.written.firstOpenOn", values)
          : say("activity.review.verdict.written.openedOn", values);
      case "reopened":
        return say("activity.review.verdict.written.openedOn", values);
      case "arrived":
        return say("activity.review.verdict.written.arrivedOn", values);
      case "asked":
        return say("activity.review.verdict.written.askedOn", values);
    }
  };
  return (verdict, replies, days) => {
    const time = text.clock(verdict.writtenAtMs);
    const count = say("activity.review.verdict.replies", { count: replies });
    const writeDay = localTodayDateKey(new Date(verdict.writtenAtMs));
    const date =
      writeDay === days.rideDateKey
        ? null
        : text.writtenDay(writeDay, yearOf(writeDay) !== yearOf(days.todayDateKey));
    const marked = before(verdict.marker);
    if (marked !== null) {
      return say("activity.review.verdict.meta", { written: marked, replies: count });
    }
    if (!verdict.usedPlan) {
      return date === null
        ? say("activity.review.verdict.metaNoPlan", { time, replies: count })
        : say("activity.review.verdict.metaNoPlanOn", { date, time, replies: count });
    }
    return say("activity.review.verdict.meta", {
      written:
        date === null
          ? writtenSameDay(verdict, replies, time)
          : writtenOn(verdict, replies, { date, time }),
      replies: count,
    });
  };
}
