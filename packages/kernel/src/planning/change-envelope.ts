import { z } from "zod";

export const UlidSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
export const RevisionNumberSchema = z.number().int().positive();
const TotalsSchema = z.object({
  plan: z.number().nonnegative(),
  weeks: z.array(z.object({ number: RevisionNumberSchema, minutes: z.number().nonnegative() })),
});
export const PlanChangeEnvelopeSchema = z
  .object({
    title: z.string().min(1).max(20000),
    details: z.string().min(1).max(20000).optional(),
    intent: z.json(),
    diff: z.array(
      z.strictObject({
        workoutId: z.string(),
        before: z.json(),
        after: z.json(),
        reason: z.enum(["race-window", "weekly-hours", "hard-week-done"]).optional(),
      }),
    ),
    totals: z.object({ before: TotalsSchema, after: TotalsSchema }),
    supersedes: UlidSchema.nullable(),
    premises: z.array(
      z.object({ id: z.string(), label: z.string(), source: z.string(), value: z.json() }),
    ),
    confidence: z.string(),
    supportingEvents: z
      .strictObject({ before: z.array(z.json()), after: z.array(z.json()) })
      .optional(),
  })
  .strict();
export type PlanChangeEnvelope = z.infer<typeof PlanChangeEnvelopeSchema>;
