import type {
  AnswerCoachCardRpcParams,
  AnswerCoachCardRpcResult,
} from "@enduragent/coach-contract";
import type { CoachCardActions } from "../state/coach-card-slice";

export const TIMELINE_REFRESH_MS = 15_000;

export function createCoachCardActions(input: {
  readonly answer: (request: AnswerCoachCardRpcParams) => Promise<AnswerCoachCardRpcResult>;
  readonly refreshTimeline: () => Promise<void>;
  readonly cancelPlanChange: () => Promise<void>;
  readonly openRide: (activityId: string) => void;
  readonly askCoach: (draft: string) => void;
  readonly openCalendarWeek: (dateKey: number) => void;
  readonly signInAgain: () => void;
  readonly syncNow: () => void;
}): CoachCardActions {
  const answer = async (request: AnswerCoachCardRpcParams): Promise<boolean> => {
    let answered = false;
    try {
      answered = (await input.answer(request)).status === "answered";
    } catch {
      answered = false;
    }
    await input.refreshTimeline();
    return answered;
  };
  return {
    answer,
    async notNow(changeId) {
      await input.cancelPlanChange();
      return answer({ answer: "not-now", changeId });
    },
    openRide: (activityId) => input.openRide(activityId),
    askCoach: (draft) => input.askCoach(draft),
    openCalendarWeek: (dateKey) => input.openCalendarWeek(dateKey),
    signInAgain: () => input.signInAgain(),
    syncNow: () => input.syncNow(),
  };
}

export function startTimelineRefresh(input: {
  readonly refresh: () => Promise<void>;
  readonly chatOnScreen: () => boolean;
  readonly every?: number;
}): () => void {
  const tick = (): void => {
    if (input.chatOnScreen()) void input.refresh();
  };
  const timer = globalThis.setInterval(tick, input.every ?? TIMELINE_REFRESH_MS);
  return () => globalThis.clearInterval(timer);
}
