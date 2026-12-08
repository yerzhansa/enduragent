import type { PlanCreationDraft, StoredPlanChangeIntent } from "@enduragent/coach-contract";
import {
  applyScheduleIntent,
  type CreationLimitRule,
  type CreationLimits,
  type LimitIntent,
  type ScheduleIntent,
} from "@enduragent/sport-cycling";
import { draftLimitsOf } from "./draft-limits.js";

export function supportingEventRules(draft: PlanCreationDraft): CreationLimits {
  const { availability, rules } = draftLimitsOf(draft);
  return { availability, rules };
}

type KeepEasyIntent = Extract<StoredPlanChangeIntent, { kind: "no-hard-training" }>;

export function keepEasyWindows(
  applied: readonly { readonly changeId: string; readonly intent: StoredPlanChangeIntent }[],
): { changeId: string; start: string; end: string; endedEarly: boolean }[] {
  const ends = new Map(
    applied.flatMap(({ intent }) =>
      intent.kind === "end-no-hard-training" ? [[intent.changeId, intent.end] as const] : [],
    ),
  );
  return applied.flatMap(({ changeId, intent }) => {
    if (intent.kind !== "no-hard-training") return [];
    const ended = ends.get(changeId);
    const end = ended !== undefined && ended < intent.end ? ended : intent.end;
    return end < intent.start
      ? []
      : [{ changeId, start: intent.start, end, endedEarly: ended !== undefined }];
  });
}

function todayRules(applied: readonly StoredPlanChangeIntent[]): CreationLimitRule[] {
  const latest = new Map<string, Extract<StoredPlanChangeIntent, { kind: "life-happened" }>>();
  for (const intent of applied)
    if (intent.kind === "life-happened") latest.set(intent.date, intent);
  return [...latest.values()].flatMap(({ date, rule }): CreationLimitRule[] => {
    switch (rule.kind) {
      case "date-duration":
        return [{ kind: "date-duration", date, minutes: rule.minutes }];
      case "time-off":
        return [{ kind: "time-off", start: date, end: date }];
      case "original":
        return [];
    }
  });
}

export function planChangeRules(
  draft: PlanCreationDraft,
  applied: readonly { readonly changeId: string; readonly intent: StoredPlanChangeIntent }[],
) {
  const { availability, rules } = supportingEventRules(draft);
  const intents = applied.map(({ intent }) => intent);
  return {
    availability,
    rules: [...rules, ...todayRules(intents)],
    changes: [
      ...intents.flatMap((intent): LimitIntent[] => {
        switch (intent.kind) {
          case "weekday-duration":
          case "weekday-unavailable":
          case "hard-weekday":
          case "weekly-duration":
          case "longest-workout":
          case "easy-ride":
            return [intent];
          default:
            return [];
        }
      }),
      ...keepEasyWindows(applied).map(({ start, end }): KeepEasyIntent => ({
        kind: "no-hard-training",
        start,
        end,
      })),
    ],
  };
}

export function applyPlanChangeRule(input: {
  readonly draft: PlanCreationDraft;
  readonly todayDateKey: number;
  readonly completedWorkoutIds: ReadonlySet<string>;
  readonly intent: ScheduleIntent;
  readonly rules: ReturnType<typeof planChangeRules>;
}) {
  const changed = applyScheduleIntent(input);
  return input.intent.kind === "easy-ride" && changed.diff.length === 0
    ? { explanation: "There is no ride on that day that I can make easy." }
    : changed;
}
