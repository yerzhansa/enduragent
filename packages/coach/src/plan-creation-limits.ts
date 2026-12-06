import type { IntentTranslationPort } from "@enduragent/engine";
import {
  PLAN_CREATION_UNMATCHED_LIMITS,
  PlanCreationLimitRuleSchema,
  PlanCreationReadLimitsRpcResultSchema,
  type PlanCreationReadLimitsRpcResult,
} from "@enduragent/coach-contract";
import { z } from "zod";

const LimitsReadingSchema = z
  .object({
    rules: z.array(PlanCreationLimitRuleSchema).max(32),
    unmatched: z.array(z.string()).max(20),
  })
  .strict();

const LIMITS_EXPECTATIONS = [
  "Read every training limit the athlete states into rules: weekday limits, group rides, time off, one-day limits, and Training Restrictions with their dates.",
  "Put every part of the text that no rule can express into unmatched, copied word for word from the athlete's text.",
  "Never invent a weekday, date, duration, or effort the text does not state.",
].join(" ");

export async function readPlanCreationLimits(
  translator: IntentTranslationPort,
  text: string,
  today: string,
): Promise<PlanCreationReadLimitsRpcResult> {
  const reading = await translator.translateIntent(text, LimitsReadingSchema, {
    field: "limits",
    candidates: [],
    events: [],
    today,
    expectations: LIMITS_EXPECTATIONS,
  });
  if (reading === null) return { status: "failed" };
  return PlanCreationReadLimitsRpcResultSchema.parse({
    status: "read",
    rules: reading.rules,
    unmatched: reading.unmatched
      .map((fragment) => fragment.trim().slice(0, PLAN_CREATION_UNMATCHED_LIMITS.length).trim())
      .filter((fragment) => fragment.length > 0)
      .slice(0, PLAN_CREATION_UNMATCHED_LIMITS.fragments),
  });
}
