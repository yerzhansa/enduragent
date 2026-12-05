import { addCivilDays, dateKeyFromText, weekdayForDateKey } from "@enduragent/kernel/planning";
import type { CreationAvailability, CreationLimitRule } from "./creation-limits.js";
import { civilText } from "./creation-week-sessions.js";
import type { PeriodizedWeek } from "./plan-builder.js";
import type { CycleFocus } from "./schemas.js";

export type CreationFocus = "raise-ftp" | "endurance" | "climbing" | "general";
export type CreationBaseline = "regular" | "occasional" | "starting-again";

export type CreationFtpChoice =
  | { readonly kind: "eftp" | "typed"; readonly watts: number }
  | { readonly kind: "test-first" | "by-feel" | "intervals-ftp" };

export type CreationWeek = CreationAvailability & { readonly baseline: CreationBaseline };

export interface CreationBuildInput {
  readonly goal:
    | { readonly kind: "event"; readonly name: string; readonly date: string }
    | { readonly kind: "focus"; readonly focus: CreationFocus; readonly weeks: number };
  readonly week: CreationWeek;
  readonly limits: { readonly rules: readonly CreationLimitRule[] };
  readonly overrides: {
    readonly start?: string;
    readonly ftp?: CreationFtpChoice;
    readonly maxHardSessionsPerWeek?: 1 | 2 | 3;
  };
  readonly today: string;
  readonly ftp: number | null;
  readonly firstDay: number;
  readonly fingerprintSource: unknown;
}

export type PhaseBlock = "base" | "build" | "peak" | "taper";
export type PhaseEmphasis =
  | "base-building"
  | "aerobic-development"
  | "threshold"
  | "vo2max"
  | "race-prep"
  | "taper"
  | "recovery"
  | "maintenance"
  | "general-fitness";

export interface WeekPhase {
  readonly block: PhaseBlock;
  readonly emphasis: PhaseEmphasis;
  readonly easier: boolean;
}

const PHASES: Readonly<Record<CycleFocus, Omit<WeekPhase, "easier">>> = {
  base_building: { block: "base", emphasis: "base-building" },
  aerobic_development: { block: "base", emphasis: "aerobic-development" },
  general_fitness: { block: "base", emphasis: "general-fitness" },
  maintenance: { block: "base", emphasis: "maintenance" },
  recovery: { block: "base", emphasis: "recovery" },
  threshold: { block: "build", emphasis: "threshold" },
  vo2max: { block: "build", emphasis: "vo2max" },
  race_prep: { block: "peak", emphasis: "race-prep" },
  taper: { block: "taper", emphasis: "taper" },
};

export function weekPhase(period: PeriodizedWeek): WeekPhase {
  return { ...PHASES[period.phase], easier: period.focus === "recovery" };
}

export function defaultStart(today: string, firstDay: number, eventDate: string | null): string {
  const todayKey = dateKeyFromText(today);
  const weekday = weekdayForDateKey(todayKey) || 7;
  const start = civilText(addCivilDays(todayKey, (firstDay - weekday + 7) % 7));
  return eventDate !== null && start > eventDate ? today : start;
}

export function draftFtp(input: Pick<CreationBuildInput, "ftp" | "overrides">): number | null {
  const choice = input.overrides.ftp;
  switch (choice?.kind) {
    case undefined:
    case "intervals-ftp":
      return input.ftp;
    case "eftp":
    case "typed":
      return choice.watts;
    case "test-first":
    case "by-feel":
      return null;
  }
}

export function growingLongRides(periods: readonly PeriodizedWeek[]): number[] {
  const growing = periods.filter((period) => period.focus !== "recovery");
  const first = growing[0]?.load ?? 1;
  let seen = 0;
  return periods.map((period) => {
    if (period.focus === "recovery") return period.load;
    const share = growing.length > 1 ? seen / (growing.length - 1) : 0;
    seen += 1;
    return Math.max(period.load, first + (1 - first) * share);
  });
}
