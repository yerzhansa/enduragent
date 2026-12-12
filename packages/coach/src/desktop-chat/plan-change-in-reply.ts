import type { EngineHostPorts } from "@enduragent/engine";
import type { DesktopChatPorts } from "./ports.js";

export interface PlanChangeInReply {
  readonly enginePorts: Pick<EngineHostPorts, "planChangeInReply">;
}

export function createPlanChangeInReply(_ports: () => DesktopChatPorts): PlanChangeInReply {
  return { enginePorts: {} };
}
