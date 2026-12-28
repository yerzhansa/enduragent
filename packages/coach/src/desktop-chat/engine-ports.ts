import type { ChatSenderPort, EngineHostPorts, FreeCoachPort } from "@enduragent/engine";
import type { PlanChangeInReply } from "./plan-change-in-reply.js";
import type { WorkoutCard } from "./workout-card.js";

export type ChatEnginePorts = Partial<
  WorkoutCard["enginePorts"] &
    PlanChangeInReply["enginePorts"] &
    Pick<EngineHostPorts, "toolCallLimit"> & {
      readonly chatSender: ChatSenderPort;
      readonly freeCoach: FreeCoachPort;
    }
>;

export function joinEnginePorts(
  workouts: WorkoutCard,
  changes: PlanChangeInReply,
  chatSender: ChatSenderPort,
  freeCoach: FreeCoachPort,
): ChatEnginePorts {
  return {
    ...workouts.enginePorts,
    ...changes.enginePorts,
    chatSender,
    freeCoach,
    toolCallLimit: "none",
  };
}
