import type { PlanChangeInReply } from "./plan-change-in-reply.js";
import type { WorkoutCard } from "./workout-card.js";

export type ChatEnginePorts = Partial<
  WorkoutCard["enginePorts"] & PlanChangeInReply["enginePorts"]
>;

export function joinEnginePorts(
  workouts: WorkoutCard,
  changes: PlanChangeInReply,
): ChatEnginePorts {
  return { ...workouts.enginePorts, ...changes.enginePorts };
}
