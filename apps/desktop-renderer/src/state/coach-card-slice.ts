import type { AnswerCoachCardRpcParams } from "@enduragent/coach-contract";
import type { StateCreator } from "zustand";
import type { EnduragentState } from "./store";

export interface CoachCardActions {
  answer(request: AnswerCoachCardRpcParams): Promise<boolean>;
  notNow(changeId: string): Promise<boolean>;
  openRide(activityId: string): void;
  askCoach(draft: string): void;
  openCalendarWeek(dateKey: number): void;
  signInAgain(): void;
  syncNow(): void;
}

export interface CoachCardSlice {
  readonly coachCardActions: CoachCardActions | null;
  bindCoachCardActions: (actions: CoachCardActions | null) => void;
}

export const createCoachCardSlice: StateCreator<EnduragentState, [], [], CoachCardSlice> = (
  set,
) => ({
  coachCardActions: null,
  bindCoachCardActions(actions) {
    set({ coachCardActions: actions });
  },
});
