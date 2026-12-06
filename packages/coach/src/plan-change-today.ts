import {
  PlanChangeModelSchema,
  type PlanChangeIntent,
  type PlanCreationDraft,
  type StoredPlanChangeIntent,
} from "@enduragent/coach-contract";
import type { PlanChangeEnvelope } from "@enduragent/kernel/planning";
import { keepEasyWindow, restoreAfterKeepEasy } from "@enduragent/sport-cycling";
import { z } from "zod";
import type { StandingChange } from "./plan-change-applied-intent.js";
import { keepEasyWindows } from "./plan-change-rules.js";

type Premise = PlanChangeEnvelope["premises"][number];
type EndIntent = Extract<PlanChangeIntent, { kind: "end-no-hard-training" }>;

const DAY_BOUND: ReadonlySet<StoredPlanChangeIntent["kind"]> = new Set([
  "choose-workout",
  "life-happened",
  "no-hard-training",
  "end-no-hard-training",
]);

const TodaySchema = z.object({ date: z.iso.date() }).strict();

export function civilOf(dateKey: number): string {
  const text = String(dateKey).padStart(8, "0");
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

export function todayPremise(todayDateKey: number): Premise {
  return {
    id: "today",
    label: "Today",
    source: "Your local day",
    value: { date: civilOf(todayDateKey) },
  };
}

export function isDayBound(intent: StoredPlanChangeIntent): boolean {
  return DAY_BOUND.has(intent.kind);
}

export function dayChanged(
  intent: StoredPlanChangeIntent,
  premises: readonly Premise[],
  todayDateKey: number,
): {
  readonly status: "rejected";
  readonly reason: "day-changed";
  readonly message: string;
} | null {
  if (!isDayBound(intent)) return null;
  const today = TodaySchema.safeParse(premises.find((premise) => premise.id === "today")?.value);
  if (today.success && today.data.date === civilOf(todayDateKey)) return null;
  return {
    status: "rejected",
    reason: "day-changed",
    message:
      intent.kind === "choose-workout"
        ? "The day changed while this choice was open. Request a fresh choice for today; no date was assigned."
        : "The day changed while this change was open. Nothing was changed.",
  };
}

export function restoresPlan(intent: StoredPlanChangeIntent | null): boolean {
  return intent?.kind === "life-happened" || intent?.kind === "end-no-hard-training";
}

export function runningKeepEasy(standing: readonly StandingChange[], todayDateKey: number) {
  const today = civilOf(todayDateKey);
  return (
    keepEasyWindows(standing).find((window) => !window.endedEarly && today <= window.end) ?? null
  );
}

export function keepEasyRefusal(
  intent: PlanChangeIntent,
  standing: readonly StandingChange[],
  todayDateKey: number,
): string | null {
  const running = runningKeepEasy(standing, todayDateKey);
  if (intent.kind === "no-hard-training") {
    const window = keepEasyWindow(todayDateKey);
    if (intent.start !== window.start || intent.end !== window.end)
      return "Keep it easy starts tomorrow and lasts up to 7 days.";
    return running === null ? null : "Keep it easy is already on. Change it in Main Chat.";
  }
  if (intent.kind === "end-no-hard-training") {
    if (running?.changeId !== intent.changeId) return "Keep it easy has already ended.";
    return intent.end === civilOf(todayDateKey) ? null : "I feel better ends Keep it easy today.";
  }
  return null;
}

export function keepEasyEnded(input: {
  readonly draft: PlanCreationDraft;
  readonly intent: EndIntent;
  readonly standing: readonly StandingChange[];
  readonly completedWorkoutIds: ReadonlySet<string>;
}) {
  const keepEasy = input.standing.find(({ changeId }) => changeId === input.intent.changeId);
  return restoreAfterKeepEasy({
    draft: input.draft,
    keepEasy: PlanChangeModelSchema.shape.diff.parse(keepEasy?.diff ?? []),
    end: input.intent.end,
    completedWorkoutIds: input.completedWorkoutIds,
  });
}
