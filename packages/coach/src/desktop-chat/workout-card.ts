import type { ChatAction, ChatActResult } from "@enduragent/coach-contract";
import type { EngineHostPorts } from "@enduragent/engine";
import type { ChatWorkouts, DesktopChatPorts, WorkoutHistoryClose } from "./ports.js";

export interface WorkoutCard extends ChatWorkouts, WorkoutHistoryClose {
  readonly enginePorts: Pick<EngineHostPorts, "workoutToolPolicy" | "workoutPreparation">;
  press(request: Extract<ChatAction, { kind: "workout" }>): Promise<ChatActResult>;
  turnEnded(turnId: string, outcome: "stored" | "discarded"): Promise<void>;
}

export function createWorkoutCard(_ports: () => DesktopChatPorts): WorkoutCard {
  return {
    enginePorts: {
      workoutToolPolicy: {
        modeFor: (chatId) => {
          if (chatId === "desktop") return "review-card";
          return chatId.startsWith("telegram:") ? "direct-with-confirmation" : "none";
        },
      },
    },
    view: async () => null,
    closePostedBefore: async () => "closed",
    press: async () => ({ status: "refused", reason: "failed" }),
    turnEnded: async () => undefined,
  };
}
