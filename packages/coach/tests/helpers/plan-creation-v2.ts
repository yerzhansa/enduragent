import type {
  PlanCreationActivateRpcResult,
  PlanCreationCardDraft,
  PlanCreationCardModel,
  PlanCreationInputGoal,
  PlanCreationLimits,
  PlanCreationOperations,
  PlanCreationOverrides,
  PlanCreationWeek,
} from "@enduragent/coach-contract";
import type { PlanLibraryOperations } from "../../src/plan-library-operations.js";

export interface PlanCreationTestInputs {
  readonly goal: PlanCreationInputGoal;
  readonly week: PlanCreationWeek;
  readonly limits?: PlanCreationLimits;
  readonly overrides?: PlanCreationOverrides;
}

export const FITNESS_GOAL: PlanCreationInputGoal = { kind: "focus", focus: "general", weeks: 4 };

export const FIXED_WEEK: PlanCreationWeek = {
  mode: "fixed",
  usableWeekdays: [1, 3, 5, 6],
  weeklyHoursLimit: 8,
  longestWorkoutHours: 3,
  baseline: "regular",
  source: { kind: "athlete" },
};

export const FITNESS_INPUTS: PlanCreationTestInputs = {
  goal: FITNESS_GOAL,
  week: FIXED_WEEK,
  limits: { rules: [] },
};

type CreationOperations = Pick<
  PlanCreationOperations,
  "plan_creation.start" | "plan_creation.set" | "plan_creation.activate"
>;

export async function startPlanCreation(
  host: Pick<PlanCreationOperations, "plan_creation.start">,
  commandId: string,
): Promise<PlanCreationCardModel> {
  const started = await host["plan_creation.start"]({ commandId });
  if (started.status !== "started") throw new Error(`Expected creation: ${started.reason}`);
  return started.planCreation;
}

export async function setPlanCreationInputs(
  host: Pick<PlanCreationOperations, "plan_creation.set">,
  card: PlanCreationCardModel,
  inputs: Partial<PlanCreationTestInputs>,
  nextId: () => string,
): Promise<PlanCreationCardModel> {
  let current = card;
  for (const key of ["goal", "week", "limits", "overrides"] as const) {
    const value = inputs[key];
    if (value === undefined) continue;
    const result = await host["plan_creation.set"]({
      commandId: nextId(),
      creationId: current.creationId,
      expectedVersion: current.version,
      key,
      value,
    } as Parameters<PlanCreationOperations["plan_creation.set"]>[0]);
    if (result.status !== "set") throw new Error(`Rejected ${key}: ${result.reason}`);
    current = result.planCreation;
  }
  return current;
}

export async function fillPlanCreation(
  host: Pick<PlanCreationOperations, "plan_creation.start" | "plan_creation.set">,
  inputs: PlanCreationTestInputs,
  nextId: () => string,
): Promise<PlanCreationCardModel> {
  const card = await startPlanCreation(host, nextId());
  return setPlanCreationInputs(
    host,
    card,
    { ...inputs, limits: inputs.limits ?? { rules: [] } },
    nextId,
  );
}

export interface ActivatedPlanCreation {
  readonly planId: string;
  readonly closedPlanId: string | null;
  readonly card: PlanCreationCardModel;
  readonly draft: PlanCreationCardDraft;
  readonly result: Extract<PlanCreationActivateRpcResult, { status: "activated" }>;
}

export async function activatePlanCreationCard(
  host: Pick<PlanCreationOperations, "plan_creation.activate"> &
    Partial<Pick<PlanLibraryOperations, "plan.list">>,
  card: PlanCreationCardModel,
  nextId: () => string,
): Promise<ActivatedPlanCreation> {
  if (card.draft === null) throw new Error("Expected a Draft");
  const active = host["plan.list"] === undefined ? null : (await host["plan.list"]({})).active;
  const result = await host["plan_creation.activate"]({
    commandId: nextId(),
    creationId: card.creationId,
    expectedVersion: card.version,
    incumbent: active === null ? null : { planId: active.planId, version: active.version },
    outputFingerprint: card.draft.outputFingerprint,
  });
  if (result.status !== "activated") throw new Error(`Expected activation: ${result.status}`);
  return {
    planId: result.planId,
    closedPlanId: result.closedPlanId,
    card,
    draft: card.draft,
    result,
  };
}

export async function activatePlanCreation(
  host: CreationOperations & Partial<Pick<PlanLibraryOperations, "plan.list">>,
  inputs: PlanCreationTestInputs,
  nextId: () => string,
): Promise<ActivatedPlanCreation> {
  return activatePlanCreationCard(host, await fillPlanCreation(host, inputs, nextId), nextId);
}
