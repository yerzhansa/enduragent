import type { ChatReplies, DesktopChatPorts } from "./ports.js";
import type { WorkoutCard } from "./workout-card.js";

export interface ChatSender extends ChatReplies {
  wake(): void;
}

export function createChatSender(_ports: DesktopChatPorts, _workouts: WorkoutCard): ChatSender {
  return {
    wake: () => undefined,
    running: () => null,
    stopReason: () => "app-closed",
    waitingTurnId: () => null,
  };
}
