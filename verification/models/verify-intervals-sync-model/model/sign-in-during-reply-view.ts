// View for /statechart on SignInDuringReply.tla: what the athlete sees in each model state.
type Vars = Record<string, unknown>;

const ROW: Record<string, string> = {
  none: "Not signed in",
  completing: "Completing sign-in…",
  connected: "Connected",
  "not-working": "Signed in, but not working yet",
};

const DISCONNECT: Record<string, string> = {
  none: "Not pressed",
  refused: "Not deleted: the coach is replying",
  removed: "Removed",
};

export const title = "An intervals.icu sign-in that meets a coach reply";

export const state = (v: Vars) => ({
  Settings: ROW[String(v.row)] ?? String(v.row),
  Coach: v.coach !== "ready" ? "Restarting" : v.replying === true ? "Replying" : "Free",
  Disconnect: DISCONNECT[String(v.disc)] ?? String(v.disc),
});

const STEP: Record<string, string> = {
  AppStarts: "the app opens and hands the saved sign-in to the coach",
  ReplyStarts: "a coach reply starts",
  ReplyEnds: "the reply ends",
  NetworkChanges: "the network changes",
  AthleteSignsIn: "you sign in to intervals.icu",
  CoachRestarts: "the coach process ends and starts again",
  SavedSignInMeetsNewCoach: "the app hands the saved sign-in to the new coach process",
  MainTakesOverResult: "the new coach process is ready",
  TryAfterReply: "the app sends the sign-in again after the reply",
  WaitLimitPasses: "10 minutes pass and the reply still runs",
  SlowTryWorks: "a later try works",
  TryDuringRestart: "a try finds the coach not ready",
  TryFindsNothing: "a try finds no saved sign-in",
  AthleteRetries: "you press Retry saved keys",
  AnotherPartSends: "another part of the app sends the sign-in",
  WindowReadsAgain: "Settings reads the state again",
  AthleteDisconnects: "you press Disconnect",
  RefusedDisconnectIsSentAgain: "the app sends the refused Disconnect again",
  AllSettled: "nothing happens",
};

export const step = (action: string) => STEP[action] ?? action;
