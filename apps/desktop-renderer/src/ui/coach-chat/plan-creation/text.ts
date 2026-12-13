import {
  PLAN_CREATION_HISTORY_WEEKS,
  type PlanCreationCardModel,
  type PlanCreationFocus,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { addDays, weekdayOrder } from "../../../calendar/dates";
import { dateKeyOf } from "../../../coach-chat/rows";
import { rendererPlatformProjection } from "../../../platform-copy";
import { useCalendarText } from "../../calendar/calendar-text";
import type { DayToggle } from "../../kit/DayToggles";
import { usePlanDate } from "../../plan-date";

export const FOCUS_LABELS: Readonly<Record<PlanCreationFocus, CatalogKey>> = {
  "raise-ftp": "coachChat.planCreation.focus.raiseFtp",
  endurance: "coachChat.planCreation.focus.endurance",
  climbing: "coachChat.planCreation.focus.climbing",
  general: "coachChat.planCreation.focus.general",
};

export const FOCUS_DETAILS: Readonly<Record<PlanCreationFocus, CatalogKey>> = {
  "raise-ftp": "coachChat.planCreation.focus.raiseFtpDetail",
  endurance: "coachChat.planCreation.focus.enduranceDetail",
  climbing: "coachChat.planCreation.focus.climbingDetail",
  general: "coachChat.planCreation.focus.generalDetail",
};

/** The coach process explains a Draft with no workouts in English. These two have a translation. */
const EXPLANATIONS: Readonly<Record<string, CatalogKey>> = {
  "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.":
    "coachChat.planCreation.feedback.workoutsUnavailable",
  "Choose an event date on or after the Plan start.":
    "coachChat.planCreation.feedback.eventBeforeStart",
};

/** A Monday in 1998, so that adding `isoDay - 1` days names that weekday. */
const MONDAY = 19980105;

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
    if (minutes < 60) return say("coachChat.card.duration.minutes", { minutes: whole(minutes) });
    return rest === 0
      ? say("coachChat.planCreation.hours", { hours: whole(minutes / 60) })
      : say("coachChat.planCreation.hoursMinutes", {
          hours: whole(Math.floor(minutes / 60)),
          minutes: String(rest).padStart(2, "0"),
        });
  };
  const days = (values: readonly number[]): string =>
    calendar.names([...values].sort((left, right) => left - right).map(calendar.weekday));
  const shortDate = (value: string): string => calendar.weekdayDayMonth(dateKeyOf(value));
  const dayToggles: readonly DayToggle[] = weekdayOrder(
    rendererPlatformProjection().firstDayOfWeek,
  ).map((value) => {
    const day = addDays(MONDAY, value - 1);
    const text = `${String(day).slice(0, 4)}-${String(day).slice(4, 6)}-${String(day).slice(6)}`;
    return { value, short: planDate(text, { weekday: "narrow" }), long: calendar.weekdayLong(day) };
  });
  const weekSummary = (week: PlanCreationWeek): string =>
    week.mode === "fixed"
      ? say("coachChat.planCreation.weekSummary", {
          hours: hours(week.weeklyHoursLimit),
          days: days(week.usableWeekdays),
          longest: hours(week.longestWorkoutHours),
        })
      : say("coachChat.planCreation.weekSummaryFlexible", {
          hours: hours(week.weeklyHoursLimit),
          longest: hours(week.longestWorkoutHours),
        });
  const goalName = (model: PlanCreationCardModel): string => {
    const goal = model.goal;
    if (goal === null) return say("coachChat.planCreation.newPlan");
    if (goal.kind === "focus") return say(FOCUS_LABELS[goal.focus]);
    if (goal.kind === "event-manual") return goal.name;
    return (
      model.candidates.find((candidate) => candidate.candidateId === goal.candidateId)?.name ??
      say("coachChat.planCreation.newPlan")
    );
  };
  const goalSummary = (model: PlanCreationCardModel, withWeeks: boolean): string => {
    const goal = model.goal;
    if (goal === null) return say("coachChat.planCreation.newPlan");
    if (goal.kind === "focus")
      return say("coachChat.planCreation.focusSummary", {
        focus: say(FOCUS_LABELS[goal.focus]),
        count: goal.weeks,
        weeks: whole(goal.weeks),
      });
    if (goal.kind === "event-manual")
      return say("coachChat.planCreation.eventDate", {
        name: goal.name,
        date: shortDate(goal.date),
      });
    const candidate = model.candidates.find((item) => item.candidateId === goal.candidateId);
    if (candidate === undefined) return say("coachChat.planCreation.newPlan");
    return withWeeks
      ? say("coachChat.planCreation.eventSummary", {
          name: candidate.name,
          date: shortDate(candidate.date),
          count: candidate.weeksAway,
          weeks: whole(candidate.weeksAway),
        })
      : say("coachChat.planCreation.eventDate", {
          name: candidate.name,
          date: shortDate(candidate.date),
        });
  };
  const explain = (value: string): string => {
    const key = EXPLANATIONS[value];
    return key === undefined ? value : say(key);
  };
  return {
    phrasebook,
    say,
    explain,
    calendar,
    whole,
    hours,
    weekday: calendar.weekday,
    days,
    shortDate,
    dayToggles,
    weekSummary,
    goalName,
    goalSummary,
    historyWeeks: whole(PLAN_CREATION_HISTORY_WEEKS),
  };
}
