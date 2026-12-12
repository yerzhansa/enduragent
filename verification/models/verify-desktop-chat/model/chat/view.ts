export const title = "Desktop Chat";

const MESSAGE: Record<string, string> = {
  new: "not written",
  outbox: "on its way to the Coach",
  waiting: "waiting",
  again: "waiting, goes again",
  running: "the Coach is replying",
  stopped: "stopped, Retry or Discard",
  replied: "answered",
  gone: "removed",
  erased: "ERASED UNANSWERED",
};

const WORKOUT: Record<string, string> = {
  staged: "the Coach prepares a workout",
  ready: "a workout waits for Send",
  sending: "a workout is being sent",
  partial: "some workouts were refused",
  unsure: "the app does not know if the workout arrived",
  expired: "the workout can no longer be sent",
};

export const state = (v: any) => {
  if (!v.up) return "The app is closed";
  const messages = Object.entries(v.msg as Record<string, string>)
    .filter(([, value]) => value !== "new")
    .map(([id, value]) => `message ${id}: ${MESSAGE[value]}`);
  const parts = [
    ...messages,
    v.choice !== "none" && v.choice !== "replied" ? `option answer: ${MESSAGE[v.choice]}` : "",
    v.question === "open" ? "a question is open" : "",
    v.check ? "a Plan Change check runs" : "",
    v.change === "pending" ? "a Plan Change waits" : "",
    v.change === "paused" ? "a Plan Change waits for a sync" : "",
    WORKOUT[v.ws] ?? "",
    v.draft === "v1" || v.draft === "v2" ? "a Draft Plan is open" : "",
    v.link === "missed" ? "the window missed a change" : "",
  ].filter((part) => part !== "");
  return parts.length === 0 ? "Nothing waits" : parts.join(", ");
};

const STEP: Record<string, string | null> = {
  Send: "you press Send in the text box",
  Accept: "the coach process saves the message",
  SendAgain: "the window sends the message again",
  Remove: "you press Remove",
  StartQueue: "the next messages go",
  StartChoice: "the Coach continues with your option",
  Refused: "the AI refuses the key, credit or model",
  CoachAsks: "the Coach asks a question",
  StartCheck: "the Coach checks a Plan change",
  CheckEnds: "the check ends",
  PrepareWorkout: "the Coach prepares a workout",
  ReviseWorkout: "the Coach changes the workout",
  StopOrFail: "the reply stops or fails",
  Retry: "you press Retry",
  Discard: "you press Discard",
  PressOption: "you press an option",
  PressSkip: "you press Skip",
  SendWorkout: "you press Send to intervals.icu",
  Write: "intervals.icu answers, or the answer is lost",
  CheckAndTryAgain: "you press Check and try again",
  CancelOrDismiss: "you press Cancel or Dismiss",
  DeleteHistory: "you delete the history",
  Quit: "the app quits",
  Start: "the app starts",
  ReadChange: null,
};
export const step = (action: string) => (action in STEP ? STEP[action] : action);

export const group = (v: any) => {
  if (!v.up || v.ws === "unsure" || v.link === "missed") return "attention";
  if (v.run !== "none" || v.ws === "sending") return "working";
  return "calm";
};
export const colors = { calm: "teal", working: "blue", attention: "orange" };
