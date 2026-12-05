import { z } from "zod";
import { TrainingExportCivilDateSchema } from "./training-export.js";

export const LIFE_HAPPENED_MINUTES = 45;

export const LifeHappenedOptionSchema = z.enum(["only-45-min", "cant-ride", "tired-or-sick"]);
export type LifeHappenedOption = z.infer<typeof LifeHappenedOptionSchema>;

export const LifeHappenedTapSchema = z.enum([...LifeHappenedOptionSchema.options, "undo"]);
export type LifeHappenedTap = z.infer<typeof LifeHappenedTapSchema>;

export const LifeHappenedRuleSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("date-duration"), minutes: z.literal(LIFE_HAPPENED_MINUTES) })
    .strict(),
  z.object({ kind: z.literal("time-off"), offersKeepEasy: z.boolean() }).strict(),
  z.object({ kind: z.literal("original") }).strict(),
]);
export type LifeHappenedRule = z.infer<typeof LifeHappenedRuleSchema>;

export const LifeHappenedIntentSchema = z
  .object({
    kind: z.literal("life-happened"),
    date: TrainingExportCivilDateSchema,
    workoutId: z.string().min(1).max(128),
    rule: LifeHappenedRuleSchema,
  })
  .strict();
export type LifeHappenedIntent = z.infer<typeof LifeHappenedIntentSchema>;

const RULE_OF_TAP: Readonly<Record<LifeHappenedTap, LifeHappenedRule>> = {
  "only-45-min": { kind: "date-duration", minutes: LIFE_HAPPENED_MINUTES },
  "cant-ride": { kind: "time-off", offersKeepEasy: false },
  "tired-or-sick": { kind: "time-off", offersKeepEasy: true },
  undo: { kind: "original" },
};

export function lifeHappenedRule(tap: LifeHappenedTap): LifeHappenedRule {
  return RULE_OF_TAP[tap];
}

export function lifeHappenedOption(rule: LifeHappenedRule): LifeHappenedOption | null {
  switch (rule.kind) {
    case "date-duration":
      return "only-45-min";
    case "time-off":
      return rule.offersKeepEasy ? "tired-or-sick" : "cant-ride";
    case "original":
      return null;
  }
}

const CivilDate = TrainingExportCivilDateSchema;

export const PlanChangeReceiptSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("life-happened"),
      date: CivilDate,
      result: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("ride"), minutes: z.number().positive().max(1440) }).strict(),
        z.object({ kind: z.literal("rest") }).strict(),
        z.object({ kind: z.literal("pool") }).strict(),
      ]),
    })
    .strict(),
  z.object({ kind: z.literal("life-happened-undone"), date: CivilDate }).strict(),
  z
    .object({
      kind: z.literal("keep-easy"),
      end: CivilDate,
      ended: z
        .object({ atMs: z.number().int().nonnegative(), hardFrom: CivilDate })
        .strict()
        .nullable(),
    })
    .strict(),
  z.object({ kind: z.literal("feel-better"), hardFrom: CivilDate }).strict(),
]);
export type PlanChangeReceipt = z.infer<typeof PlanChangeReceiptSchema>;
