import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import { athleteCardOf, planOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import { NAMED_ATHLETES, type NamedAthlete } from "../athletes/named-athletes.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { capitalized } from "./texts.js";

export interface ShownPlan {
  readonly name: string;
  readonly origin: string;
  readonly written: WrittenPlan | { readonly whyNoPlan: string };
}

const FROM_TODAYS_PLANNER = "Written by today's planner for a made-up athlete.";
const WRITTEN_AS_AN_EXAMPLE = "Written by hand as an example of a good plan.";

function plannedFor({ name, input, known }: NamedAthlete): ShownPlan {
  const draft = buildCreationDraft(input);
  return {
    name: capitalized(name),
    origin: FROM_TODAYS_PLANNER,
    written:
      draft.kind === "draft"
        ? { plan: planOf(draft), athlete: { ...athleteCardOf(input), ...known } }
        : { whyNoPlan: draft.explanation },
  };
}

export const shownPlans = (): readonly ShownPlan[] => [
  ...NAMED_ATHLETES.map(plannedFor),
  { name: PLAN_A.plan.title, origin: WRITTEN_AS_AN_EXAMPLE, written: PLAN_A },
  { name: PLAN_B.plan.title, origin: WRITTEN_AS_AN_EXAMPLE, written: PLAN_B },
];
