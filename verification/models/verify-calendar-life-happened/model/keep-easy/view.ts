// View for /statechart: Keep it easy until I feel better, over several days.
type Vars = Record<string, unknown>;

export const title = "Keep it easy and I feel better";

const applied = (v: Vars) =>
  Array.isArray(v.kState) ? v.kState.filter((entry) => entry === "applied").length : 0;

export const state = (v: Vars) => {
  if (v.editOverwritten === true) return "I feel better overwrote the athlete's edit";
  if (v.restoredTooEarly === true) return "A hard workout came back today or earlier";
  if (v.endedTwice === true) return "I feel better ended a window that was not running";
  if (v.slot === "feel") return `I feel better confirm open (day ${String(v.today)})`;
  if (v.slot === "keep1" || v.slot === "keep2") return `Keep it easy confirm open (day ${String(v.today)})`;
  if (applied(v) > 0) return `Day ${String(v.today)}: ${applied(v)} Keep it easy window(s) approved`;
  return `Day ${String(v.today)}: training as planned`;
};

export const group = (v: Vars) => {
  if (v.slot !== "none") return "confirm";
  if (applied(v) > 0) return "easy";
  return "planned";
};

export const colors = {
  planned: "gray",
  confirm: "blue",
  easy: "teal",
};

const STEP: Record<string, string> = {
  PreviewKeepEasy: "athlete clicks Keep it easy",
  ApproveKeepEasy: "athlete approves Keep it easy",
  PreviewFeelBetter: "athlete clicks I feel better (maybe from yesterday's read)",
  ApproveFeelBetter: "athlete approves I feel better",
  Decline: "athlete says Not now",
  AthleteChangesWorkout: "athlete changes a workout Keep it easy made easy",
  DayEnds: "midnight",
};

export const step = (action: string) => STEP[action] ?? action;
