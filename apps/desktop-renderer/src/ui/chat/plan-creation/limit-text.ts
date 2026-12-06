import type { PlanCreationLimitRule } from "@enduragent/coach-contract";
import type { PlanCreationText } from "./text";

function windowed(
  text: PlanCreationText,
  limit: string,
  window: { readonly start?: string; readonly end?: string },
): string {
  const { say, shortDate } = text;
  if (window.start !== undefined && window.end !== undefined)
    return say("chat.planCreation.limit.between", {
      limit,
      start: shortDate(window.start),
      end: shortDate(window.end),
    });
  if (window.start !== undefined)
    return say("chat.planCreation.limit.from", { limit, start: shortDate(window.start) });
  if (window.end !== undefined)
    return say("chat.planCreation.limit.until", { limit, end: shortDate(window.end) });
  return limit;
}

export function limitText(text: PlanCreationText, rule: PlanCreationLimitRule): string {
  const { say, weekday, hours, shortDate } = text;
  const duration = (minutes: number): string => hours(minutes / 60);
  switch (rule.kind) {
    case "no-hard-training":
      return windowed(text, say("chat.planCreation.limit.noHard"), rule);
    case "no-training":
      return windowed(text, say("chat.planCreation.limit.noTraining"), rule);
    case "max-duration":
      return windowed(
        text,
        say("chat.planCreation.limit.maxDuration", { duration: duration(rule.minutes) }),
        rule,
      );
    case "time-off":
      return say("chat.planCreation.limit.away", {
        start: shortDate(rule.start),
        end: shortDate(rule.end),
      });
    case "fixed-ride":
      return say(
        rule.effort === "hard"
          ? "chat.planCreation.limit.fixedRideHard"
          : "chat.planCreation.limit.fixedRide",
        { day: weekday(rule.day), duration: duration(rule.minutes) },
      );
    case "weekday-duration":
      return say("chat.planCreation.limit.weekdayDuration", {
        day: weekday(rule.day),
        duration: duration(rule.minutes),
      });
    case "weekday-unavailable":
      return say("chat.planCreation.limit.weekdayUnavailable", { day: weekday(rule.day) });
    case "hard-weekday":
      return say("chat.planCreation.limit.hardWeekday", { day: weekday(rule.day) });
    case "date-duration":
      return say("chat.planCreation.limit.dateDuration", {
        date: shortDate(rule.date),
        duration: duration(rule.minutes),
      });
  }
}
