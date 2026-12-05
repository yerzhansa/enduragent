import { weekdayForDateKey } from "@enduragent/kernel/planning";
import type { CommitmentRule } from "./commitments.js";
import { civilText } from "./creation-week-sessions.js";

export type CreationAvailability =
  | {
      readonly mode: "fixed";
      readonly weeklyHoursLimit: number;
      readonly longestWorkoutHours: number;
      readonly usableWeekdays: readonly number[];
    }
  | {
      readonly mode: "flexible";
      readonly weeklyHoursLimit: number;
      readonly longestWorkoutHours: number;
    };

interface RestrictionWindow {
  readonly start?: string;
  readonly end?: string;
}

export type CreationLimitRule =
  | { readonly kind: "weekday-duration"; readonly day: number; readonly minutes: number }
  | { readonly kind: "weekday-unavailable"; readonly day: number }
  | { readonly kind: "hard-weekday"; readonly day: number }
  | {
      readonly kind: "fixed-ride";
      readonly day: number;
      readonly minutes: number;
      readonly effort: "easy" | "hard";
    }
  | { readonly kind: "time-off"; readonly start: string; readonly end: string }
  | { readonly kind: "date-duration"; readonly date: string; readonly minutes: number }
  | (RestrictionWindow & { readonly kind: "no-training" | "no-hard-training" })
  | (RestrictionWindow & { readonly kind: "max-duration"; readonly minutes: number });

export interface CreationLimits {
  readonly availability: CreationAvailability;
  readonly rules: readonly CreationLimitRule[];
}

export interface CreationLimitAnswers {
  availability:
    | {
        mode: "fixed";
        weeklyHoursLimit: number;
        longestWorkoutHours: number;
        usableWeekdays: readonly number[];
      }
    | { mode: "flexible"; weeklyHoursLimit: number; longestWorkoutHours: number };
  restriction:
    | { kind: "none" }
    | { kind: "no-training" | "no-hard-training"; endDate?: string }
    | { kind: "max-duration"; hours: number; endDate?: string };
  commitments:
    | { kind: "none" }
    | {
        kind: "interpreted";
        text: string;
        rules: readonly CommitmentRule[];
        status: "confirmed" | "clarify";
      };
}

export interface DayRule {
  readonly unavailable: boolean;
  readonly hardReplacement: "easy" | "endurance" | null;
  readonly minutes: number;
}

function availabilityOf(availability: CreationAvailability): CreationAvailability {
  const { weeklyHoursLimit, longestWorkoutHours } = availability;
  return availability.mode === "fixed"
    ? {
        mode: "fixed",
        weeklyHoursLimit,
        longestWorkoutHours,
        usableWeekdays: availability.usableWeekdays,
      }
    : { mode: "flexible", weeklyHoursLimit, longestWorkoutHours };
}

function restrictionRules(
  restriction: CreationLimitAnswers["restriction"],
): readonly CreationLimitRule[] {
  if (restriction.kind === "none") return [];
  const window = restriction.endDate === undefined ? {} : { end: restriction.endDate };
  return restriction.kind === "max-duration"
    ? [{ kind: "max-duration", minutes: restriction.hours * 60, ...window }]
    : [{ kind: restriction.kind, ...window }];
}

export function limitsOfAnswers(answers: CreationLimitAnswers): CreationLimits {
  const { commitments } = answers;
  const confirmed =
    commitments.kind === "interpreted" && commitments.status === "confirmed"
      ? commitments.rules
      : [];
  return {
    availability: availabilityOf(answers.availability),
    rules: [...confirmed, ...restrictionRules(answers.restriction)],
  };
}

function activeOn(date: string, window: RestrictionWindow): boolean {
  return (
    (window.start === undefined || window.start <= date) &&
    (window.end === undefined || date <= window.end)
  );
}

export function rulesFor(limits: CreationLimits, key: number): DayRule {
  const { availability, rules } = limits;
  const date = civilText(key);
  const weekday = weekdayForDateKey(key) || 7;
  let unavailable = false;
  let noHardTraining = false;
  let hardWeekday = false;
  let minutes = availability.longestWorkoutHours * 60;
  for (const rule of rules) {
    switch (rule.kind) {
      case "weekday-duration":
        if (rule.day === weekday) minutes = Math.min(minutes, rule.minutes);
        break;
      case "weekday-unavailable":
        if (rule.day === weekday) unavailable = true;
        break;
      case "hard-weekday":
        if (rule.day === weekday) hardWeekday = true;
        break;
      case "fixed-ride":
        break;
      case "time-off":
        if (rule.start <= date && date <= rule.end) unavailable = true;
        break;
      case "date-duration":
        if (rule.date === date) minutes = Math.min(minutes, rule.minutes);
        break;
      case "no-training":
        if (activeOn(date, rule)) unavailable = true;
        break;
      case "no-hard-training":
        if (activeOn(date, rule)) noHardTraining = true;
        break;
      case "max-duration":
        if (activeOn(date, rule)) minutes = Math.min(minutes, rule.minutes);
        break;
      default: {
        const unknown: never = rule;
        throw new Error(`Unsupported Athlete Rule: ${JSON.stringify(unknown)}`);
      }
    }
  }
  return {
    unavailable,
    hardReplacement: noHardTraining ? "easy" : hardWeekday ? "endurance" : null,
    minutes: Math.floor(minutes),
  };
}
