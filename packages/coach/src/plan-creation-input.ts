import {
  PlanCreationInputGoalSchema,
  PlanCreationLimitsSchema,
  PlanCreationOverridesSchema,
  PlanCreationWeekSchema,
  type PlanCreationInputGoal,
  type PlanCreationLimits,
  type PlanCreationOverrides,
  type PlanCreationSetRpcParams,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  PlanCreationStoreError,
  type PlanCreationSeedV1,
  type PlanCreationSnapshot,
} from "@enduragent/kernel/planning";
import type { CreationBuildInput } from "@enduragent/sport-cycling";
import { z } from "zod";
import { v1InputsOf, type V1AnswerRow } from "./plan-creation-v1.js";

export interface PlanCreationInputs {
  readonly goal: PlanCreationInputGoal | null;
  readonly week: PlanCreationWeek | null;
  readonly limits: PlanCreationLimits | null;
  readonly overrides: PlanCreationOverrides;
}

type InputValueOf<Params> = Params extends { key: unknown; value: unknown }
  ? Pick<Params, "key" | "value">
  : never;
export type PlanCreationInputValue = InputValueOf<PlanCreationSetRpcParams>;

const StoredInputSchema = z.object({ version: z.literal(2), value: z.unknown() }).strict();

const corrupt = (): never => {
  throw new PlanCreationStoreError("corrupt-record");
};

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return corrupt();
  }
}

function stored<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : corrupt();
}

export function encodePlanCreationInput(input: PlanCreationInputValue): string {
  return canonicalJson({ version: 2, value: input.value });
}

export function readPlanCreationInputs(snapshot: PlanCreationSnapshot): PlanCreationInputs {
  const v1Rows: V1AnswerRow[] = [];
  const v2: { -readonly [K in keyof PlanCreationInputs]?: PlanCreationInputs[K] } = {};
  for (const answer of snapshot.answers) {
    const value = parsedJson(answer.valueJson);
    const input = StoredInputSchema.safeParse(value);
    if (!input.success) {
      v1Rows.push({ sequence: answer.sequence, answerKey: answer.answerKey, value });
      continue;
    }
    switch (answer.answerKey) {
      case "goal":
        v2.goal = stored(PlanCreationInputGoalSchema, input.data.value);
        break;
      case "week":
        v2.week = stored(PlanCreationWeekSchema, input.data.value);
        break;
      case "limits":
        v2.limits = stored(PlanCreationLimitsSchema, input.data.value);
        break;
      case "overrides":
        v2.overrides = stored(PlanCreationOverridesSchema, input.data.value);
        break;
      default:
        return corrupt();
    }
  }
  const v1 = v1InputsOf(v1Rows);
  return {
    goal: v2.goal ?? v1.goal,
    week: v2.week ?? v1.week,
    limits: v2.limits ?? v1.limits,
    overrides: v2.overrides ?? v1.overrides,
  };
}

export function resolveGoal(
  goal: PlanCreationInputGoal | null,
  seed: PlanCreationSeedV1 | null,
): CreationBuildInput["goal"] | null {
  if (goal === null) return null;
  switch (goal.kind) {
    case "event-candidate": {
      const candidate = seed?.eventCandidates.find((item) => item.candidateId === goal.candidateId);
      return candidate === undefined
        ? null
        : { kind: "event", name: candidate.name, date: candidate.date };
    }
    case "event-manual":
      return { kind: "event", name: goal.name, date: goal.date };
    case "focus":
      return goal;
  }
}

export function goalEventDate(
  goal: PlanCreationInputGoal | null,
  seed: PlanCreationSeedV1 | null,
): string | null {
  const resolved = resolveGoal(goal, seed);
  return resolved?.kind === "event" ? resolved.date : null;
}
