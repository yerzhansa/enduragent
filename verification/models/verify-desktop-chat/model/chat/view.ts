export const title = "Desktop Chat";

const MESSAGE: Record<string, string> = {
  new: "not written",
  outbox: "on its way to the Coach",
  waiting: "waiting",
  again: "waiting, goes again",
  running: "the Coach is replying",
  stopped: "stopped, Retry or Discard",
  replied: "answered",
  gone: "left",
  erased: "ERASED UNANSWERED",
};

const NO_REPLY = new Set(["none", "message", "skip", "cleared", "replied"]);

const WORKOUT: Record<string, string> = {
  staged: "the Coach prepares a workout",
  revised: "the Coach prepares a new version of the workout",
  ready: "a workout waits for Send",
  sending: "a workout is being sent",
  partial: "some workouts were not sent",
  unsure: "the app does not know if the workout arrived",
};

const TURN: Record<string, string> = {
  talk: "the Coach is replying",
  saved: "the cards of the reply are saved",
  stored: "the reply is saved",
  posted: "the card is after the reply",
  paused: "a reply is stopped, or waits to go again",
};

const CHANGE: Record<string, string> = {
  pending: "a Plan Change waits",
  paused: "a Plan Change waits for a sync",
};

/** Each model has some of these variables, so each part looks only at its own. */
export const state = (v: any) => {
  if (v.link === "off") return "The app is closed";
  const messages = Object.entries((v.msg ?? {}) as Record<string, string>)
    .filter(([, value]) => value !== "new")
    .map(([id, value]) => `message ${id}: ${MESSAGE[value]}`);
  const questions = Object.values((v.question ?? {}) as Record<string, string>).map((value) =>
    value === "open"
      ? "a question is open"
      : NO_REPLY.has(value)
        ? ""
        : `option: ${MESSAGE[value]}`,
  );
  const live = v.ws in WORKOUT;
  const parts = [
    ...messages,
    ...questions,
    v.msg === undefined ? (TURN[v.turn] ?? "") : "",
    v.queue === "waits" ? "a message waits" : "",
    v.check ? "a Plan Change check runs" : "",
    CHANGE[v.change] ?? "",
    WORKOUT[v.ws] ?? "",
    live && v.past ? "the day of the workout passed" : "",
    live && v.account === "none" ? "the workout has no account yet" : "",
    live && v.account === "other" ? "another intervals.icu account is connected" : "",
    v.workout === "open" ? "a workout card is open" : "",
    v.workout === "sending" ? "a workout is being sent" : "",
    v.hold?.includes?.("refused") ? "the AI refused the last try" : "",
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
  RemoveLands: "the coach process gets the Remove",
  CheckAiAgain: "the app tries the AI again",
  StartQueue: "the next messages go",
  StartOption: "the Coach continues with your option",
  Refused: "the AI refuses the key, credit or model",
  CoachAsks: "the Coach asks a question",
  CoachChangesPlan: "the Coach proposes a Plan Change",
  SaveNote: "the Coach saves a note in the memory",
  HoldSave: "after Retry, the app does not write a save at once",
  SaveBesideHeld: "the app writes the old note again, in the same step as the held save",
  SettleSave: "the app writes a held save when it is a new fact",
  Refuse: "the AI refuses, and the turn waits to go again",
  StartCheck: "the Coach checks a Plan change",
  CheckEnds: "the check ends",
  CoachApplies: "the Coach applies the Plan Change itself",
  PrepareWorkout: "the Coach prepares a workout",
  RequestClosesCard: "a new request closes the old workout card",
  ReviseWorkout: "the Coach changes the workout",
  StopOrFail: "the reply stops or fails",
  CutOff: "the reply is cut off before its end",
  SaveCards: "the workout is saved",
  StoreTurn: "the reply is saved",
  PostCard: "the card is put after the reply",
  CloseTurn: "the messages of the reply leave the queue",
  Retry: "you press Retry",
  RetryByItself: "the stopped reply goes again by itself",
  Discard: "you press Discard",
  PressOption: "you press an option",
  PressSkip: "you press Skip",
  SendWorkout: "you press Send to intervals.icu",
  LookForLostAnswer: "the app looks for the workout in intervals.icu",
  Write: "intervals.icu answers, or the answer is lost",
  CheckAndTryAgain: "you press Check and try again",
  CancelOrDismiss: "you press Cancel or Dismiss",
  DeleteHistory: "you delete the history",
  AiChanges: "you connect, change or disconnect the AI",
  ProviderStops: "the provider stops to accept the key, credit or model",
  ProviderWorksAgain: "you add credit on the provider's page",
  LimitReached: "the daily limit is reached",
  LimitLifts: "the daily limit lifts",
  DayPasses: "the day of the workout passes",
  AccountChanges: "you connect another intervals.icu account, or the first one again",
  Quit: "the app quits",
  Start: "the app starts",
  TurnMoves: "the reply goes on, stops or ends",
  QueueMoves: "a message comes or goes",
  WorkoutMoves: "the workout card changes",
  Window: null,
};
export const step = (action: string) => (action in STEP ? STEP[action] : action);

export const group = (v: any) => {
  if (v.link === "off" || v.ws === "unsure" || v.link === "missed") return "attention";
  const replying = !["none", "paused"].includes(v.reply ?? v.turn);
  if (replying || v.ws === "sending" || v.workout === "sending") return "working";
  return "calm";
};
export const colors = { calm: "teal", working: "blue", attention: "orange" };
