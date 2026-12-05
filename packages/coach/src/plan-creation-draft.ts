import { createHash } from "node:crypto";
import {
  PlanCreationCardDraftSchema,
  type PlanCreationCardDraft,
  type PlanCreationFtpFacts,
  type PlanCreationHistory,
  type PlanCreationInput,
  type PlanCreationInputGoal,
  type PlanCreationLimits,
  type PlanCreationOverrides,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import type { PlanCreationSeedV1 } from "@enduragent/kernel/planning";
import { buildCreationDraft, type CreationWeek } from "@enduragent/sport-cycling";
import { effectiveFtpChoice, intervalsFtpWatts } from "./plan-creation-ftp.js";
import { resolveGoal } from "./plan-creation-input.js";

export interface PlanCreationBuildContext {
  readonly today: string;
  readonly firstDay: number;
  readonly ftp: PlanCreationFtpFacts;
  readonly history: PlanCreationHistory | null;
}

export interface PlanCreationBuildInputs {
  readonly goal: PlanCreationInputGoal;
  readonly week: PlanCreationWeek;
  readonly limits: PlanCreationLimits;
  readonly overrides: PlanCreationOverrides;
}

export type PlanCreationBuild =
  | { readonly kind: "draft"; readonly draft: PlanCreationCardDraft }
  | { readonly kind: "no-workouts"; readonly explanation: string };

export const planCreationDigest = (value: unknown): string =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");

function builderWeek(week: PlanCreationWeek): CreationWeek {
  const { weeklyHoursLimit, longestWorkoutHours, baseline } = week;
  return week.mode === "fixed"
    ? {
        mode: "fixed",
        weeklyHoursLimit,
        longestWorkoutHours,
        usableWeekdays: week.usableWeekdays,
        baseline,
      }
    : { mode: "flexible", weeklyHoursLimit, longestWorkoutHours, baseline };
}

export function buildPlanCreationDraft(
  inputs: PlanCreationBuildInputs,
  seed: PlanCreationSeedV1 | null,
  context: PlanCreationBuildContext,
): PlanCreationBuild | null {
  const goal = resolveGoal(inputs.goal, seed);
  if (goal === null) return null;
  const input: PlanCreationInput = {
    version: 2,
    goal: inputs.goal,
    week: inputs.week,
    limits: inputs.limits,
    overrides: {
      ...inputs.overrides,
      ftp: effectiveFtpChoice(inputs.overrides.ftp, context.ftp),
    },
    history: context.history,
  };
  const ftp = intervalsFtpWatts(context.ftp);
  const goalInput = inputs.goal;
  const priority =
    goalInput.kind === "event-candidate"
      ? (seed?.eventCandidates.find((item) => item.candidateId === goalInput.candidateId)
          ?.priority ?? null)
      : null;
  const built = buildCreationDraft({
    goal,
    week: builderWeek(inputs.week),
    limits: { rules: inputs.limits.rules },
    overrides: input.overrides,
    today: context.today,
    ftp,
    firstDay: context.firstDay,
    fingerprintSource: { input, goal, priority, ftp, firstDay: context.firstDay },
  });
  if (built.kind === "no-workouts") return built;
  const { inputFingerprint, outputFingerprint: _builder, ...output } = built;
  const body = { ...output, input, supportingEvents: [] };
  return {
    kind: "draft",
    draft: PlanCreationCardDraftSchema.parse({
      ...body,
      inputFingerprint,
      outputFingerprint: planCreationDigest(body),
    }),
  };
}

export function hardSessionsPerWeek(draft: PlanCreationCardDraft): number {
  return Math.max(
    0,
    ...draft.weeks.map((week) => week.workouts.filter((workout) => workout.kind === "hard").length),
  );
}
