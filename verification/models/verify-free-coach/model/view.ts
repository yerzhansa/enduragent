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
const KEPT_LANE = "noCredits or thin rotated while another lane is selected";

// The OpenRouter answers to a turn; `cause` also carries the Credits service answers.
const TURN_CODES: Readonly<Record<string, string>> = {
  "401": "401",
  "402": "402",
  "403-limit": "key-limit 403",
  "403-other": "other 403",
  "404": "404",
};

// Under the VIEW of FreeCoachChart.cfg, `from` and `to` stand for every state with the
// same view, so only the fields in ChartView are exact there; `cause` can come from
// another path. In a trace of a planted break, both are exact.
const late = (from: Vars): boolean =>
  (from.fc !== "Connected" && from.fc !== "Low") || from.ai !== "free";

const refusal = (to: Vars): string =>
  TURN_CODES[to.cause.code] ?? (to.fc === "OtherDevice" ? "401" : "402");

const readResult = (to: Vars): string => {
  if (to.cause.read !== "none" && to.cause.read !== "pending") return to.cause.read;
  if (to.fc === "OutOfCredits") return "thin";
  return to.fc === "OtherDevice" ? "refused" : "more or failed";
};

// A key read runs only after a 402 or a key-limit 403 (CreditCheck in FreeCoach.tla).
const keyRead = (from: Vars, read: string): string =>
  late(from) ? "late key read" : `402 or key-limit 403, key read ${read}`;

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
      if (to.fc === "OutOfCredits") return "rotated at or below the FR-048 line";
      if (to.fc === "Low") return "rotated, low balance";
      return to.fc === "Connected" ? "granted or rotated, plenty of credits" : KEPT_LANE;
    case "NoCredits":
      return to.fc === "OutOfCredits" ? "noCredits" : KEPT_LANE;
    case "OldKeyAnswerLands":
      return to.fc === "OtherDevice" ? "401 for an earlier key" : "401 for an earlier key, dropped";
    case "LateAnswer":
      return to.fc === "OtherDevice" ? "late read or reply" : "late read or reply leaves";
    case "BalanceRead":
      if (to.fc === "OtherDevice") return "401 on a balance read";
      return to.fc === "Low" ? "balance read: low" : "balance read: no credits";
    case "TurnRefused":
      if (late(from))
        return to.fc === "OtherDevice" && from.fc !== "OtherDevice"
          ? "401 on a late turn"
          : "late refused turn";
      return `${refusal(to)} on a turn`;
    case "KeyReadAnswers":
      if (from.fc === "Connected" && to.fc === "Low") return keyRead(from, "in the low band");
      return keyRead(from, readResult(to));
    case "KeyReadTimesOut":
      return keyRead(from, "timed out");
    case "AthleteStartsSwitch":
      return "connect another lane";
    case "NewLaneConnects":
      return "new lane connected";
    case "SwitchStops":
      return "canceled or failed";
    case "AthleteSignsOut":
      return "sign out";
    case "AthleteConfirmsDelete":
      if (from.fc === "SigningIn") return "confirm delete during a sign-in";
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
