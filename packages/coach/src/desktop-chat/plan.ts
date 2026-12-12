import {
  PlanChangeEventSourceSchema,
  type ChatPlan,
  type DecidedPlanChange,
  type ListPlansResult,
  type PlanChangeModel,
  type PlanChangeWorkout,
} from "@enduragent/coach-contract";

function short(workout: PlanChangeWorkout | null) {
  if (workout === null) return null;
  const { name, kind, date, minutes, supportingEventId } = workout;
  return {
    name,
    kind,
    date,
    minutes,
    ...(supportingEventId === undefined ? {} : { supportingEventId }),
  };
}

function decided(
  { changeId, title, intent, resultRevisionNumber, undo, receipt, diff, premises }: PlanChangeModel,
  status: DecidedPlanChange["status"],
): DecidedPlanChange {
  const isShort = ({ before, after }: PlanChangeModel["diff"][number]) =>
    diff.length === 1 || Boolean(before?.supportingEventId ?? after?.supportingEventId);
  const source = premises.find(({ id }) => id === "event-source")?.value;
  return {
    changeId,
    status,
    title,
    intent,
    resultRevisionNumber,
    undo,
    ...(receipt === undefined ? {} : { receipt }),
    changedWorkouts: diff.length,
    shortDiff: diff.filter(isShort).map(({ before, after, keptEdit }) => ({
      before: short(before),
      after: short(after),
      keptEdit: keptEdit !== undefined,
    })),
    eventSource: PlanChangeEventSourceSchema.safeParse(source).data ?? null,
  };
}

export function chatPlan(list: ListPlansResult): ChatPlan {
  const { calendarConnected, changesPaused, creation, changes } = list;
  const pending: ChatPlan["pending"] = [];
  const old: DecidedPlanChange[] = [];
  for (const change of changes) {
    if (change.status === "pending") pending.push(change);
    else old.push(decided(change, change.status));
  }
  let active: ChatPlan["active"] = null;
  if (list.active !== null) {
    const { supportingEventCandidates: _candidates, ...rest } = list.active;
    active = rest;
  }
  return { calendarConnected, changesPaused, creation, active, pending, decided: old };
}
