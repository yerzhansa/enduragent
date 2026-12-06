import {
  PlanCreationOverridesSchema,
  PlanCreationWeekSchema,
  type PlanCreationCardModel,
  type PlanCreationLimitRule,
} from "@enduragent/coach-contract";
import type { PlanCreationChange } from "@enduragent/engine";
import { canonicalJson } from "@enduragent/kernel/archive";
import type { PlanCreationInputValue } from "./plan-creation-input.js";

const sameRule = (left: PlanCreationLimitRule, right: PlanCreationLimitRule): boolean =>
  canonicalJson(left) === canonicalJson(right);

function weekChange(
  card: PlanCreationCardModel,
  change: Extract<PlanCreationChange, { kind: "week" }>,
): PlanCreationInputValue | null {
  const base = card.week.value ?? card.week.prefill;
  if (base === null) return null;
  const { kind: _kind, ...fields } = change;
  const mode = fields.mode ?? base.mode;
  const usableWeekdays =
    fields.usableWeekdays ?? (base.mode === "fixed" ? base.usableWeekdays : undefined);
  const week = PlanCreationWeekSchema.safeParse({
    mode,
    weeklyHoursLimit: fields.weeklyHoursLimit ?? base.weeklyHoursLimit,
    longestWorkoutHours: fields.longestWorkoutHours ?? base.longestWorkoutHours,
    baseline: fields.baseline ?? base.baseline,
    source: { kind: "athlete" },
    ...(mode === "fixed" ? { usableWeekdays } : {}),
  });
  return week.success ? { key: "week", value: week.data } : null;
}

function overridesChange(
  card: PlanCreationCardModel,
  change: Extract<PlanCreationChange, { kind: "overrides" }>,
): PlanCreationInputValue | null {
  const next: Record<string, unknown> = { ...card.overrides };
  for (const key of ["start", "ftp", "maxHardSessionsPerWeek"] as const) {
    const value = change[key];
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  const overrides = PlanCreationOverridesSchema.safeParse(next);
  return overrides.success ? { key: "overrides", value: overrides.data } : null;
}

export function coachChangeInput(
  card: PlanCreationCardModel,
  change: PlanCreationChange,
): PlanCreationInputValue | null {
  const rules = card.limits?.rules ?? [];
  switch (change.kind) {
    case "week":
      return weekChange(card, change);
    case "overrides":
      return overridesChange(card, change);
    case "add-limit":
      return rules.some((rule) => sameRule(rule, change.rule)) || rules.length >= 32
        ? null
        : { key: "limits", value: { rules: [...rules, change.rule] } };
    case "remove-limit": {
      const kept = rules.filter((rule) => !sameRule(rule, change.rule));
      return kept.length === rules.length ? null : { key: "limits", value: { rules: kept } };
    }
  }
}
