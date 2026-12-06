// View for /statechart: the Calendar's Life happened controller in the renderer.
type Vars = Record<string, unknown>;

export const title = "Calendar Life happened controller";

export const state = (v: Vars) => {
  if (v.wrongSurface === true) return "A finished action closed or flagged the other popover";
  if (v.overlap === true) return "Two actions ran at once";
  if (v.confirmIgnored === true) return "Approve or Not now acted on the wrong confirm";
  if (v.rpcAfterDispose === true) return "An action started after the Calendar was torn down";
  if (v.open === "banner" && v.busy === false && v.pending !== "banner" && v.error === false)
    return "I feel better popover open with no confirm";
  if (v.busy === true) return `Running ${String(v.runKind)} from the ${String(v.runSurface)} popover`;
  if (v.error === true) return `Error shown on the ${String(v.open)} popover`;
  if (v.open === "today") return "Today's Life happened popover open";
  if (v.open === "banner") return "Keeping it easy popover open";
  return "Calendar idle";
};

export const group = (v: Vars) => {
  if (v.busy === true) return "busy";
  if (v.open === "today") return "today";
  if (v.open === "banner") return "banner";
  return "idle";
};

export const colors = {
  idle: "gray",
  today: "teal",
  banner: "blue",
  busy: "yellow",
};

const STEP: Record<string, string> = {
  AthleteOpensToday: "athlete opens the Life happened popover under today's workout",
  AthleteCloses: "athlete closes the popover",
  AthleteFeelsBetter: "athlete clicks the Keeping it easy banner (I feel better)",
  AthleteTaps: "athlete taps a Life happened option",
  AthleteKeepsEasy: "athlete clicks Keep it easy",
  AthleteConfirms: "athlete clicks Approve or Not now on the open confirm",
  RpcSettles: "the coach daemon answers the action",
  RunEnds: "the Calendar refresh finishes and the action ends",
  Dispose: "the Calendar is torn down (pagehide)",
};

export const step = (action: string) => STEP[action] ?? action;
