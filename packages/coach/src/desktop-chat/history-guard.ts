import type { ChatHistoryGuard } from "../coach-timeline/delete-history.js";
import type { DesktopChatPorts } from "./ports.js";
import type { ChatSender } from "./sender.js";
import { chatQueue } from "./state.js";
import type { WorkoutCard } from "./workout-card.js";

export function createChatHistoryGuard(
  ports: () => DesktopChatPorts,
  sender: ChatSender,
  workouts: WorkoutCard,
): ChatHistoryGuard {
  return {
    hold: (work) => sender.hold(() => sender.settled().then(work)),
    refusal() {
      if (sender.running() !== null) return "reply-running";
      const record = chatQueue(ports());
      if (record.claim !== undefined && record.claim.status !== "waiting") return "reply-stopped";
      const [first] = record.items;
      if (first === undefined) return null;
      return first.kind === "option" ? "option-waiting" : "message-waiting";
    },
    workoutSending: async () => (await workouts.view())?.state.kind === "sending",
    closePostedBefore: (beforeMs) => workouts.closePostedBefore(beforeMs),
  };
}
