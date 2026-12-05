import { z } from "zod";
import {
  PlanCreationCivilDateSchema,
  PlanCreationUlidSchema,
  PlanCreationWeekdaySchema,
} from "./plan-creation-values.js";

export const PLAN_CREATION_INPUT_KEYS = ["goal", "week", "limits", "overrides"] as const;

export const PLAN_CREATION_TYPED_FTP_WATTS = { min: 50, max: 600 } as const;
export const PlanCreationEstimateWattsSchema = z.number().int().min(1).max(9_999);
export const PlanCreationFtpChoiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("eftp"), watts: PlanCreationEstimateWattsSchema }).strict(),
  z.object({ kind: z.literal("test-first") }).strict(),
  z
    .object({
      kind: z.literal("typed"),
      watts: z
        .number()
        .int()
        .min(PLAN_CREATION_TYPED_FTP_WATTS.min)
        .max(PLAN_CREATION_TYPED_FTP_WATTS.max),
    })
    .strict(),
  z.object({ kind: z.literal("by-feel") }).strict(),
  z.object({ kind: z.literal("intervals-ftp") }).strict(),
]);
export type PlanCreationFtpChoice = z.infer<typeof PlanCreationFtpChoiceSchema>;

export const PlanCreationFocusSchema = z.enum(["raise-ftp", "endurance", "climbing", "general"]);
export type PlanCreationFocus = z.infer<typeof PlanCreationFocusSchema>;

export const PlanCreationInputGoalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("event-candidate"), candidateId: PlanCreationUlidSchema }).strict(),
  z
    .object({
      kind: z.literal("event-manual"),
      name: z.string().min(1).max(512),
      date: PlanCreationCivilDateSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("focus"),
      focus: PlanCreationFocusSchema,
      weeks: z.number().int().min(4).max(24),
    })
    .strict(),
]);
export type PlanCreationInputGoal = z.infer<typeof PlanCreationInputGoalSchema>;

export const PLAN_CREATION_WEEK_PRESET_IDS = ["3-days-4h", "4-days-6h", "5-days-8h"] as const;
export type PlanCreationWeekPreset = (typeof PLAN_CREATION_WEEK_PRESET_IDS)[number];

const endsOnOrAfterStart = (window: { start?: string; end?: string }): boolean =>
  window.start === undefined || window.end === undefined || window.end >= window.start;

export const PlanCreationWeekSourceSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("history"),
      windowStart: PlanCreationCivilDateSchema,
      windowEnd: PlanCreationCivilDateSchema,
    })
    .strict()
    .refine((source) => source.windowEnd >= source.windowStart, { path: ["windowEnd"] }),
  z.object({ kind: z.literal("preference"), preferenceId: PlanCreationUlidSchema }).strict(),
  z.object({ kind: z.literal("preset"), preset: z.enum(PLAN_CREATION_WEEK_PRESET_IDS) }).strict(),
  z.object({ kind: z.literal("athlete") }).strict(),
]);
export type PlanCreationWeekSource = z.infer<typeof PlanCreationWeekSourceSchema>;

export const PlanCreationBaselineSchema = z.enum(["regular", "occasional", "starting-again"]);
export type PlanCreationBaseline = z.infer<typeof PlanCreationBaselineSchema>;

const halfHours = (min: number, max: number) => z.number().min(min).max(max).multipleOf(0.5);
const usualWeekFields = {
  weeklyHoursLimit: halfHours(1, 30),
  longestWorkoutHours: halfHours(1, 8),
  baseline: PlanCreationBaselineSchema,
  source: PlanCreationWeekSourceSchema,
};
const longestFitsTheWeek = (week: { weeklyHoursLimit: number; longestWorkoutHours: number }) =>
  week.longestWorkoutHours <= week.weeklyHoursLimit;

export const PlanCreationWeekSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("fixed"),
      usableWeekdays: z
        .array(PlanCreationWeekdaySchema)
        .min(1)
        .max(7)
        .refine((weekdays) => new Set(weekdays).size === weekdays.length),
      ...usualWeekFields,
    })
    .strict()
    .refine(longestFitsTheWeek, { path: ["longestWorkoutHours"] }),
  z
    .object({ mode: z.literal("flexible"), ...usualWeekFields })
    .strict()
    .refine(longestFitsTheWeek, { path: ["longestWorkoutHours"] }),
]);
export type PlanCreationWeek = z.infer<typeof PlanCreationWeekSchema>;

export const PLAN_CREATION_WEEK_PRESETS = {
  "3-days-4h": {
    mode: "fixed",
    usableWeekdays: [2, 4, 6],
    weeklyHoursLimit: 4,
    longestWorkoutHours: 2,
  },
  "4-days-6h": {
    mode: "fixed",
    usableWeekdays: [2, 4, 6, 7],
    weeklyHoursLimit: 6,
    longestWorkoutHours: 2.5,
  },
  "5-days-8h": {
    mode: "fixed",
    usableWeekdays: [2, 3, 4, 6, 7],
    weeklyHoursLimit: 8,
    longestWorkoutHours: 3,
  },
} as const satisfies Record<
  PlanCreationWeekPreset,
  Omit<Extract<PlanCreationWeek, { mode: "fixed" }>, "baseline" | "source">
>;

const LimitMinutesSchema = z.number().int().positive().max(1440);
const restrictionWindow = {
  start: PlanCreationCivilDateSchema.optional(),
  end: PlanCreationCivilDateSchema.optional(),
};

export const PlanCreationLimitRuleSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("weekday-duration"),
      day: PlanCreationWeekdaySchema,
      minutes: LimitMinutesSchema,
    })
    .strict(),
  z.object({ kind: z.literal("weekday-unavailable"), day: PlanCreationWeekdaySchema }).strict(),
  z.object({ kind: z.literal("hard-weekday"), day: PlanCreationWeekdaySchema }).strict(),
  z
    .object({
      kind: z.literal("fixed-ride"),
      day: PlanCreationWeekdaySchema,
      minutes: LimitMinutesSchema,
      effort: z.enum(["easy", "hard"]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("time-off"),
      start: PlanCreationCivilDateSchema,
      end: PlanCreationCivilDateSchema,
    })
    .strict()
    .refine(endsOnOrAfterStart, { path: ["end"] }),
  z
    .object({
      kind: z.literal("date-duration"),
      date: PlanCreationCivilDateSchema,
      minutes: LimitMinutesSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal("no-training"), ...restrictionWindow })
    .strict()
    .refine(endsOnOrAfterStart, { path: ["end"] }),
  z
    .object({ kind: z.literal("no-hard-training"), ...restrictionWindow })
    .strict()
    .refine(endsOnOrAfterStart, { path: ["end"] }),
  z
    .object({ kind: z.literal("max-duration"), minutes: LimitMinutesSchema, ...restrictionWindow })
    .strict()
    .refine(endsOnOrAfterStart, { path: ["end"] }),
]);
export type PlanCreationLimitRule = z.infer<typeof PlanCreationLimitRuleSchema>;

export const PlanCreationLimitsSchema = z
  .object({ rules: z.array(PlanCreationLimitRuleSchema).max(32) })
  .strict();
export type PlanCreationLimits = z.infer<typeof PlanCreationLimitsSchema>;

export const PlanCreationOverridesSchema = z
  .object({
    start: PlanCreationCivilDateSchema.optional(),
    ftp: PlanCreationFtpChoiceSchema.optional(),
    maxHardSessionsPerWeek: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  })
  .strict();
export type PlanCreationOverrides = z.infer<typeof PlanCreationOverridesSchema>;

export const PLAN_CREATION_HISTORY_WEEKS = 6;

export const PlanCreationHistorySchema = z
  .object({
    weeks: z
      .array(
        z
          .object({
            start: PlanCreationCivilDateSchema,
            rides: z.number().int().min(0),
            seconds: z.number().int().min(0),
          })
          .strict(),
      )
      .length(PLAN_CREATION_HISTORY_WEEKS),
    longestRideSeconds: z.number().int().min(0),
  })
  .strict();
export type PlanCreationHistory = z.infer<typeof PlanCreationHistorySchema>;

export const PlanCreationInputSchema = z
  .object({
    version: z.literal(2),
    goal: PlanCreationInputGoalSchema,
    week: PlanCreationWeekSchema,
    limits: PlanCreationLimitsSchema,
    overrides: PlanCreationOverridesSchema,
    history: PlanCreationHistorySchema.nullable(),
  })
  .strict();
export type PlanCreationInput = z.infer<typeof PlanCreationInputSchema>;
