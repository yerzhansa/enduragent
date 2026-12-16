// Labels for reading FreeCoach.tla results with the /statechart skill. The state
// names are those of the spec 005 diagram, so the two can be compared directly.

interface Vars {
  readonly fc: string;
  readonly key: string;
  readonly ai: string;
  readonly account: { readonly grant: string; readonly band: string };
  readonly cause: { readonly code: string; readonly read: string };
}

const DELETING = new Set(["EraseWithKey", "GoogleForErase", "EraseWithCode"]);

export const title = "Free Coach on Desktop";

export const state = (v: Vars): string[] => (DELETING.has(v.fc) ? ["Deleting", v.fc] : [v.fc]);

export const group = (v: Vars): string => {
  if (v.fc === "Connected" || v.fc === "Low") return "working";
  if (v.fc === "OutOfCredits" || v.fc === "OtherDevice" || v.fc === "Paused") return "blocked";
  if (v.fc === "SignedOut") return "out";
  return "flow";
};

export const colors: Record<string, string> = {
  working: "teal",
  blocked: "orange",
  out: "tan",
  flow: "blue",
};

const ENDED = "cancel, timeout, failure, 429 or 503";
const ERASE_ENDED = "erase failed, sign-in canceled or failed";

export const step = (action: string, from: Vars, to: Vars): string | null => {
  switch (action) {
    case "AthleteStartsSignIn":
      if (from.fc === "OtherDevice") return "Sign in again";
      if (from.fc === "Paused") return "try again";
      return "Continue with Google";
    case "SignInStops":
    case "SignInTimesOut":
    case "SignInFails":
    case "SignInAnswerLost":
      return ENDED;
    case "GrantsPaused":
      return "grants_paused";
    case "AthleteLeavesPaused":
      return "use your own AI";
    case "Granted":
    case "Rotated":
      return to.fc === "Low" ? "rotated, low balance" : "granted or rotated, plenty of credits";
    case "NoCredits":
      return "noCredits";
    case "BalanceRead":
      if (to.fc === "OtherDevice") return "401 on a balance read";
      return to.fc === "Low" ? "balance read: low" : "balance read: no credits";
    case "TurnRefused":
      return "401 on a turn";
    case "KeyReadAnswers":
      return "402 or key-limit 403, key read thin";
    case "AthleteStartsSwitch":
      return "connect another lane";
    case "NewLaneConnects":
      return "new lane connected";
    case "SwitchStops":
      return "canceled or failed";
    case "AthleteSignsOut":
      return "sign out";
    case "AthleteConfirmsDelete":
      return from.fc === "SignedOut" ? "delete from Privacy, used before" : "confirm delete";
    case "EraseKeyRefused":
      return "401";
    case "EraseSignInDone":
      return "sign-in done";
    case "Erased":
      return "erased";
    case "EraseFails":
    case "EraseTimesOut":
    case "EraseAnswerLost":
    case "EraseSignInStops":
      return ERASE_ENDED;
    default:
      return action;
  }
};
