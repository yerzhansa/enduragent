import type {
  LifeHappenedOption,
  ListPlansResult,
  PlanCalendarLifeHappened,
  PlanCalendarWasPlanned,
  PlanChangeIntervals,
  PlanChangeModel,
} from "@enduragent/coach-contract";
import type { PlanCalendarRead } from "./grid";

export const LIFE_HAPPENED_OPTIONS: readonly LifeHappenedOption[] = [
  "only-45-min",
  "cant-ride",
  "tired-or-sick",
];

const CALENDAR_INTENTS: ReadonlySet<string> = new Set([
  "life-happened",
  "no-hard-training",
  "end-no-hard-training",
]);

export type LifeHappenedReach = "sent" | "waiting" | "plan";

export type LifeHappenedConfirm =
  | { readonly kind: "tap"; readonly change: PlanChangeModel }
  | { readonly kind: "keep-easy"; readonly change: PlanChangeModel }
  | { readonly kind: "feel-better"; readonly change: PlanChangeModel };

export function calendarPlanChange(change: Pick<PlanChangeModel, "intent">): boolean {
  return CALENDAR_INTENTS.has(change.intent.kind);
}

export function mainChatPendingChange(change: Pick<PlanChangeModel, "intent" | "status">): boolean {
  return change.status === "pending" && !calendarPlanChange(change);
}

export function mainChatLibrary(library: ListPlansResult | null): ListPlansResult | null {
  if (library === null || !library.changes.some((change) => calendarPlanChange(change))) {
    return library;
  }
  return {
    ...library,
    changes: library.changes.filter(
      (change) => change.status !== "pending" || !calendarPlanChange(change),
    ),
  };
}

export function shownOptions(view: PlanCalendarLifeHappened): readonly LifeHappenedOption[] {
  return LIFE_HAPPENED_OPTIONS.filter(
    (option) => view.options.includes(option) || view.applied?.option === option,
  );
}

export function lifeHappenedReach(intervals: PlanChangeIntervals): LifeHappenedReach {
  switch (intervals) {
    case "written":
    case "written-later-weeks":
      return "sent";
    case "waiting":
      return "waiting";
    case "later-weeks":
    case "not-connected":
    case "unchanged":
      return "plan";
  }
}

export function civilDate(dateKey: number): string {
  const text = String(dateKey).padStart(8, "0");
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

export function dateKeyOf(civil: string): number {
  return Number(civil.replaceAll("-", ""));
}

function pendingChange(
  library: ListPlansResult | null,
  changeId: string | null,
): PlanChangeModel | null {
  if (changeId === null) return null;
  return (
    library?.changes.find(
      (change) => change.changeId === changeId && change.status === "pending",
    ) ?? null
  );
}

export function todayConfirm(
  read: PlanCalendarRead | null,
  library: ListPlansResult | null,
): LifeHappenedConfirm | null {
  const change = pendingChange(library, read?.plan?.lifeHappened?.pendingChangeId ?? null);
  if (change?.intent.kind === "life-happened") return { kind: "tap", change };
  if (change?.intent.kind === "no-hard-training") return { kind: "keep-easy", change };
  return null;
}

export function bannerConfirm(
  read: PlanCalendarRead | null,
  library: ListPlansResult | null,
): LifeHappenedConfirm | null {
  const change = pendingChange(library, read?.plan?.keepingEasy?.pendingChangeId ?? null);
  return change?.intent.kind === "end-no-hard-training" ? { kind: "feel-better", change } : null;
}

export function wasPlannedOn(
  read: PlanCalendarRead,
  dateKey: number,
): readonly PlanCalendarWasPlanned[] {
  return (read.plan?.wasPlanned ?? []).filter((entry) => entry.dateKey === dateKey);
}

export function wasOf(
  read: PlanCalendarRead,
  planWorkoutId: string,
): PlanCalendarWasPlanned | undefined {
  return read.plan?.wasPlanned.find((entry) => entry.planWorkoutId === planWorkoutId);
}

export function restCards(
  read: PlanCalendarRead,
  dateKey: number,
  workoutIds: readonly string[],
): readonly PlanCalendarWasPlanned[] {
  if (read.plan?.lifeHappened?.dateKey === dateKey) return [];
  return wasPlannedOn(read, dateKey).filter(
    (entry) => entry.planWorkoutId === null || !workoutIds.includes(entry.planWorkoutId),
  );
}
