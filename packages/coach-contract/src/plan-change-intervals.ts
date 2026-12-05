import { z } from "zod";

export const PlanChangeIntervalsSchema = z.enum([
  "written",
  "written-later-weeks",
  "later-weeks",
  "waiting",
  "not-connected",
  "unchanged",
]);
export type PlanChangeIntervals = z.infer<typeof PlanChangeIntervalsSchema>;
