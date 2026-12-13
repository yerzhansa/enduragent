import type { ChatHistoryGuard } from "../../src/coach-timeline/delete-history.js";

/** The desktop Chat's Delete history guard with no reply, message or workout in flight. */
export const IDLE_CHAT: ChatHistoryGuard = {
  hold: (work) => work(),
  refusal: () => null,
  workoutSending: async () => false,
  closePostedBefore: async () => "closed",
};
