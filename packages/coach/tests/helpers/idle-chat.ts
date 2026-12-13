import type { ChatHistoryGuard } from "../../src/coach-timeline/delete-history.js";

export const IDLE_CHAT: ChatHistoryGuard = {
  hold: (work) => work(),
  refusal: () => null,
  workoutSending: async () => false,
  closePostedBefore: async () => "closed",
};
