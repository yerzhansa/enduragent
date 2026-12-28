import type { Effort, Weekday } from "./plan.js";

export interface DateWindow {
  readonly from: string | null;
  readonly to: string | null;
}

export type AthleteRule =
  | { readonly kind: "weekday-blocked"; readonly weekday: Weekday }
  | { readonly kind: "weekday-minutes"; readonly weekday: Weekday; readonly minutes: number }
  | { readonly kind: "weekday-without-hard"; readonly weekday: Weekday }
  | (DateWindow & { readonly kind: "dates-blocked" })
  | (DateWindow & { readonly kind: "dates-minutes"; readonly minutes: number })
  | (DateWindow & { readonly kind: "dates-without-hard" })
  | {
      readonly kind: "group-ride";
      readonly weekday: Weekday;
      readonly minutes: number;
      readonly effort: Effort;
    };

export type AthleteGoal =
  | { readonly kind: "event"; readonly date: string }
  | {
      readonly kind: "focus";
      readonly focus: "raise-ftp" | "endurance" | "climbing" | "general";
      readonly weeks: number;
    };

export type EventType =
  | "criterium"
  | "road-race"
  | "time-trial"
  | "gran-fondo"
  | "century"
  | "stage-race"
  | "ultra";

export interface AthleteCard {
  readonly weeklyMinutesLimit: number;
  readonly longestRideMinutes: number;
  readonly rideDays:
    | { readonly kind: "chosen"; readonly weekdays: readonly Weekday[] }
    | { readonly kind: "flexible" };
  readonly rules: readonly AthleteRule[];
  readonly maxHardSessionsPerWeek: number | null;
  readonly goal: AthleteGoal;
  readonly recentRiding: "regular" | "occasional" | "starting-again";
  readonly ftpWatts: number | null;
  readonly today?: string;
  readonly chosenStart?: string;
  readonly weekStartsOn?: Weekday;
  readonly testFirst?: boolean;
  readonly eventType?: EventType;
  readonly recentWeeklyMinutes?: number;
  readonly recentWeeklyLoad?: number;
  readonly longestRecentRideMinutes?: number;
  readonly weeksOff?: number;
}
