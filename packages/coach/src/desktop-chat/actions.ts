import type { ChatActParams, ChatActResult } from "@enduragent/coach-contract";
import type { DesktopChatPorts } from "./ports.js";
import type { ChatSender } from "./sender.js";
import type { WorkoutCard } from "./workout-card.js";

export function createChatActions(
  _ports: DesktopChatPorts,
  _sender: ChatSender,
  _workouts: WorkoutCard,
): (request: ChatActParams) => Promise<ChatActResult> {
  return async () => ({ status: "refused", reason: "failed" });
}
