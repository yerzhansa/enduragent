import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { NAMED_ATHLETES } from "./named-athletes.js";
import { sampleAthletes } from "./random-athletes.js";

function todaysPlans(
  input: CreationBuildInput,
  known: Partial<AthleteCard> = {},
): readonly WrittenPlan[] {
  const draft = buildCreationDraft(input);
  if (draft.kind !== "draft") return [];
  return [{ plan: planOf(draft), athlete: { ...athleteCardOf(input), ...known } }];
}

export const plansForNamedAthletes = (): readonly (readonly [string, WrittenPlan])[] =>
  NAMED_ATHLETES.flatMap(({ name, input, known }) =>
    todaysPlans(input, known).map((written) => [name, written] as const),
  );

export const plansForRandomAthletes = (seed: number, count: number): readonly WrittenPlan[] =>
  sampleAthletes(seed, count).flatMap((input) => todaysPlans(input));
