// View for /statechart: a Life happened tap in the coach daemon, beside Main Chat.
type Vars = Record<string, unknown>;

export const title = "Life happened tap and the one preview row";

export const state = (v: Vars) => {
  if (v.tapWithoutUndo === true) return "A tap was applied with no Undo";
  if (v.staleApplied === true) return "A tap from an old Calendar read was applied";
  if (v.undoNotOriginal === true) return "Undo did not bring back the planned workout";
  if (v.w2Today === true && v.w1 !== "off") return "Today holds two workouts";
  if (v.wanted !== "none" && v.slot !== v.wanted && v.tap === "idle")
    return "Main Chat's proposal is gone";
  if (v.tap !== "idle") return `Tap ${String(v.tapOption)}: ${String(v.tap)}`;
  if (v.slot === "tapConfirm") return "Tap waits for the intervals.icu confirm";
  if (v.slot === "keepEasy") return "Keep it easy confirm open";
  if (v.slot === "A" || v.slot === "B") return `Main Chat proposal ${String(v.slot)} pending`;
  if (v.standing !== "none" && v.w2Today === true)
    return `Today: ${String(v.standing)} applied, then another workout chosen for today`;
  if (v.standing !== "none" && v.rode === true)
    return `Today: ${String(v.standing)} applied, then a ride synced`;
  if (v.standing !== "none") return `Today: ${String(v.standing)} applied`;
  return "Today as planned";
};

export const group = (v: Vars) => {
  if (v.tap !== "idle") return "tap";
  if (v.slot !== "none") return "pending";
  if (v.standing !== "none") return "applied";
  return "planned";
};

export const colors = {
  planned: "gray",
  pending: "blue",
  applied: "teal",
  tap: "yellow",
};

const STEP: Record<string, string> = {
  MainChatProposes: "Main Chat proposes a Plan Change",
  MainChatNotNow: "athlete says Not now to Main Chat's proposal",
  MainChatApproves: "athlete approves Main Chat's proposal",
  ChooseW2ForToday: "athlete chooses another pool workout for today",
  CalendarKeepEasy: "athlete clicks Keep it easy",
  CalendarKeepEasyDecided: "athlete approves or declines Keep it easy",
  ApproveTapConfirm: "athlete approves the tap's intervals.icu confirm",
  NotNowTapConfirm: "athlete says Not now to the tap's confirm",
  RideSyncs: "today's ride syncs",
  TodayEditedInIntervals: "athlete edits today's workout in intervals.icu",
  TapSent: "athlete taps a Life happened option or Undo",
  TapReadsMainChatChange: "the tap reads the pending Main Chat change (outside its transaction)",
  TapCommits: "the tap's transaction commits",
  TapReproposes: "the tap proposes the Main Chat change again (after its transaction)",
};

export const step = (action: string) => STEP[action] ?? action;
