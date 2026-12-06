import {
  PLAN_CREATION_HISTORY_WEEKS,
  type PlanCreationCardModel,
  type PlanCreationFocus,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useCalendarText } from "../../calendar/calendar-text";
import { weekdayOrder } from "../../../calendar/dates";
import { rendererPlatformProjection } from "../../../platform-copy";
import { chatFeedbackMessage } from "../copy";
import { usePlanDate } from "../../plan-date";
import type { DayToggle } from "../../kit/DayToggles";

export const FOCUS_LABELS: Readonly<Record<PlanCreationFocus, CatalogKey>> = {
  "raise-ftp": "chat.planCreation.focus.raiseFtp",
  endurance: "chat.planCreation.focus.endurance",
  climbing: "chat.planCreation.focus.climbing",
  general: "chat.planCreation.focus.general",
};

export const FOCUS_DETAILS: Readonly<Record<PlanCreationFocus, CatalogKey>> = {
  "raise-ftp": "chat.planCreation.focus.raiseFtpDetail",
  endurance: "chat.planCreation.focus.enduranceDetail",
  climbing: "chat.planCreation.focus.climbingDetail",
  general: "chat.planCreation.focus.generalDetail",
};

export function dateKey(value: string): number {
  return Number(value.replaceAll("-", ""));
}

function sampleWeekday(isoDay: number): string {
  return `1998-01-${String(4 + isoDay).padStart(2, "0")}`;
}

export type PlanCreationText = ReturnType<typeof usePlanCreationText>;

export function usePlanCreationText() {
  const phrasebook = usePhrasebook();
  const { say, format } = phrasebook;
  const planDate = usePlanDate();
  const calendar = useCalendarText();
  const whole = (value: number): string => format.number(value, { useGrouping: false });
  const hours = (value: number): string => {
    const minutes = Math.round(value * 60);
    const rest = minutes % 60;
    if (minutes < 60) return say("chat.card.duration.minutes", { minutes: whole(minutes) });
    return rest === 0
      ? say("chat.planCreation.hours", { hours: whole(minutes / 60) })
      : say("chat.planCreation.hoursMinutes", {
          hours: whole(Math.floor(minutes / 60)),
          minutes: String(rest).padStart(2, "0"),
        });
  };
  const weekday = (isoDay: number): string => calendar.weekday(isoDay);
  const days = (values: readonly number[]): string =>
    calendar.names([...values].sort((left, right) => left - right).map(weekday));
  const shortDate = (value: string): string =>
    planDate(value, { weekday: "short", day: "numeric", month: "short" });
  const dayToggles: readonly DayToggle[] = weekdayOrder(
    rendererPlatformProjection().firstDayOfWeek,
  ).map((value) => ({
    value,
    short: planDate(sampleWeekday(value), { weekday: "narrow" }),
    long: planDate(sampleWeekday(value), { weekday: "long" }),
  }));
  const weekSummary = (week: PlanCreationWeek): string =>
    week.mode === "fixed"
      ? say("chat.planCreation.weekSummary", {
          hours: hours(week.weeklyHoursLimit),
          days: days(week.usableWeekdays),
          longest: hours(week.longestWorkoutHours),
        })
      : say("chat.planCreation.weekSummaryFlexible", {
          hours: hours(week.weeklyHoursLimit),
          longest: hours(week.longestWorkoutHours),
        });
  const goalName = (model: PlanCreationCardModel): string => {
    const goal = model.goal;
    if (goal === null) return say("chat.planCreation.newPlan");
    if (goal.kind === "focus") return say(FOCUS_LABELS[goal.focus]);
    if (goal.kind === "event-manual") return goal.name;
    return (
      model.candidates.find((candidate) => candidate.candidateId === goal.candidateId)?.name ??
      say("chat.planCreation.newPlan")
    );
  };
  const goalSummary = (model: PlanCreationCardModel, withWeeks: boolean): string => {
    const goal = model.goal;
    if (goal === null) return say("chat.planCreation.newPlan");
    if (goal.kind === "focus")
      return say("chat.planCreation.focusSummary", {
        focus: say(FOCUS_LABELS[goal.focus]),
        count: goal.weeks,
        weeks: whole(goal.weeks),
      });
    if (goal.kind === "event-manual")
      return say("chat.planCreation.eventDate", { name: goal.name, date: shortDate(goal.date) });
    const candidate = model.candidates.find((item) => item.candidateId === goal.candidateId);
    if (candidate === undefined) return say("chat.planCreation.newPlan");
    return withWeeks
      ? say("chat.planCreation.eventSummary", {
          name: candidate.name,
          date: shortDate(candidate.date),
          count: candidate.weeksAway,
          weeks: whole(candidate.weeksAway),
        })
      : say("chat.planCreation.eventDate", {
          name: candidate.name,
          date: shortDate(candidate.date),
        });
  };
  const explain = (value: string): string => {
    const message = chatFeedbackMessage(value);
    return message === null ? value : say(message);
  };
  return {
    phrasebook,
    say,
    explain,
    calendar,
    whole,
    hours,
    weekday,
    days,
    shortDate,
    dayToggles,
    weekSummary,
    goalName,
    goalSummary,
    historyWeeks: whole(PLAN_CREATION_HISTORY_WEEKS),
    planDate,
  };
}
