import type { CreationBuildInput } from "../../../src/creation-build-input.js";
import { buildCreationDraft } from "../../../src/creation-draft-builder.js";
import { NAMED_ATHLETES } from "../athletes/named-athletes.js";
import { plansForNamedAthletes } from "../athletes/todays-plans.js";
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

function whyNoPlanFor(input: CreationBuildInput): string {
  const draft = buildCreationDraft(input);
  if (draft.kind === "draft") throw new Error("The planner writes a plan for this athlete.");
  return draft.explanation;
}

export function shownPlans(): readonly ShownPlan[] {
  const planned = new Map(plansForNamedAthletes());
  return [
    ...NAMED_ATHLETES.map(({ name, input }) => ({
      name: capitalized(name),
      origin: FROM_TODAYS_PLANNER,
      written: planned.get(name) ?? { whyNoPlan: whyNoPlanFor(input) },
    })),
    { name: PLAN_A.plan.title, origin: WRITTEN_AS_AN_EXAMPLE, written: PLAN_A },
    { name: PLAN_B.plan.title, origin: WRITTEN_AS_AN_EXAMPLE, written: PLAN_B },
  ];
}
