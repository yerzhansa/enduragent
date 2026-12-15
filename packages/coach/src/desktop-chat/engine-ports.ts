import type { ChatSenderPort } from "@enduragent/engine";
import type { PlanChangeInReply } from "./plan-change-in-reply.js";
import type { WorkoutCard } from "./workout-card.js";

export type ChatEnginePorts = Partial<
  WorkoutCard["enginePorts"] &
    PlanChangeInReply["enginePorts"] & { readonly chatSender: ChatSenderPort }
>;

export function joinEnginePorts(
  workouts: WorkoutCard,
  changes: PlanChangeInReply,
  chatSender: ChatSenderPort,
): ChatEnginePorts {
  return { ...workouts.enginePorts, ...changes.enginePorts, chatSender };
}
