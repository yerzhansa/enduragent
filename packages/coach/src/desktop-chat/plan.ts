import type { ChatPlan, ListPlansResult } from "@enduragent/coach-contract";

type IntentKind = ListPlansResult["changes"][number]["intent"]["kind"];

const CALENDAR_CONFIRMS: ReadonlySet<IntentKind> = new Set([
  "life-happened",
  "no-hard-training",
  "end-no-hard-training",
]);

export function withoutCalendarConfirms(list: ListPlansResult): ListPlansResult {
  const changes = list.changes.filter(({ intent }) => !CALENDAR_CONFIRMS.has(intent.kind));
  return changes.length === list.changes.length ? list : { ...list, changes };
}

export function chatPlan(list: ListPlansResult): ChatPlan {
  const { calendarConnected, changesPaused, creation, changes, decided = [] } = list;
  let active: ChatPlan["active"] = null;
  if (list.active !== null) {
    const { supportingEventCandidates: _candidates, ...rest } = list.active;
    active = rest;
  }
  return { calendarConnected, changesPaused, creation, active, pending: changes, decided };
}
