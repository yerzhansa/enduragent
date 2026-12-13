import type { ChatPlan, ListPlansResult } from "@enduragent/coach-contract";

export function chatPlan(list: ListPlansResult): ChatPlan {
  const { calendarConnected, changesPaused, creation, changes, decided = [] } = list;
  let active: ChatPlan["active"] = null;
  if (list.active !== null) {
    const { supportingEventCandidates: _candidates, ...rest } = list.active;
    active = rest;
  }
  return { calendarConnected, changesPaused, creation, active, pending: changes, decided };
}
