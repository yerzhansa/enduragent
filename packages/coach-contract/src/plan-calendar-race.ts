import { z } from "zod";

const SecondsSchema = z.number().int().min(0).max(31_536_000);

export const PlanCalendarRaceRoleSchema = z.enum(["goal", "important", "training"]);
export type PlanCalendarRaceRole = z.infer<typeof PlanCalendarRaceRoleSchema>;

export const PLAN_CALENDAR_RACE_BARS = 100;

export const PlanCalendarRacePowerSchema = z
  .object({
    bar: z.enum(["hour", "twenty-minutes"]),
    unit: z.enum(["percent-of-ftp", "watts"]),
    bars: z
      .array(
        z
          .object({
            startS: SecondsSchema,
            endS: SecondsSchema,
            value: z.number().int().min(0).max(20_000).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(PLAN_CALENDAR_RACE_BARS),
  })
  .strict();
export type PlanCalendarRacePower = z.infer<typeof PlanCalendarRacePowerSchema>;
