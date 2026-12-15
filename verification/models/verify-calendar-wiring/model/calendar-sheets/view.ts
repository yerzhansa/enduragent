// View for /statechart: Calendar sheets, workout opener, note pairing and navigation wiring.
type Vars = Record<string, unknown>;

export const title = "Calendar sheets, workout opener, note pairing and navigation wiring";

export const state = (v: Vars) => {
  const openSheets = [
    v.workoutSheet !== "closed" ? `Workout (${String(v.workoutSheet)})` : null,
    v.detailsSheet !== "closed" ? `Details (${String(v.detailsSheet)})` : null,
    v.changeSheet !== "closed" ? `Change (${String(v.changeSheet)})` : null,
    v.moveSheet !== "closed" ? `Move (${String(v.moveSheet)})` : null,
    v.customSheet !== "closed"
      ? `Custom (${String(v.customSheet)}, ${String(v.customWeek)})`
      : null,
  ].filter(Boolean);
  return {
    View: String(v.view),
    Calendar: `${String(v.calState)} / ${String(v.calRefresh)} (${String(v.calWeek)})`,
    "Open sheets": openSheets.length === 0 ? "None" : openSheets.join(" + "),
    "Workout note": v.noteSheet === "none" ? "Closed" : `Attached to ${String(v.noteSheet)}`,
    Opener:
      v.openerPending === true
        ? `Pending ${String(v.openerWorkout)} @ ${String(v.openerWeek)} (${String(v.openerShow)})`
        : "Idle",
  };
};

const STEP: Record<string, string> = {
  SwitchView: "you switch pages in the sidebar",
  ActivatePlanInChat: "you activate a Plan in Chat (queues Calendar auto-open)",
  RunActivateMicrotask: "the Plan-activation microtask runs",
  OpenThisWeek: "you click Open Calendar (openThisWeek)",
  OpenDetailsFromNav: "you click Plan details from Chat (openDetails)",
  OpenWorkoutFromNav: "you click Open workout from Chat or Activity review (openWorkout)",
  CalendarReadResolves: "the Calendar read finishes and runs opener.observe",
  ClickPageWeek: "you click Previous / Next / Today week on Calendar",
  ClickOpenDetails: "you click Plan details on Calendar",
  ClickOpenWorkout: "you click a workout card on the Calendar grid",
  CloseWorkoutSheet: "you close the workout sheet",
  StartDetailsEnd: "you confirm End Plan in Plan details",
  FinishDetailsEnd: "End Plan finishes",
  PressReplacePlan: "you click Replace Plan in Plan details",
  OpenChangeWorking: "you open and submit Changed in intervals.icu",
  FinishChangeWorking: "Changed in intervals.icu finishes",
  OpenMoveWorking: "you open and confirm Move workout",
  FinishMoveWorking: "Move workout finishes",
  AskCoachToChange:
    "you click Ask the coach to change your Plan (Chat opens with the request in its text box)",
  ClickOpenCustom: "you click a custom workout on the Calendar grid",
  StartCustomAction: "you start Remove, Keep or Restore in the custom workout sheet",
  FinishCustomAction: "the Remove, Keep or Restore ends",
  SeeCustomResult: "you see the failed, done or outdated custom workout sheet",
  CloseCustomSheet: "you close the custom workout sheet",
  CustomSheetGone: "the shown week does not list the custom workout, so its sheet closes",
  ShowCustomInCalendar: "you press Open Calendar on a Sent line in Chat",
  StartChatSend: "you press Send on a workout card in Chat",
  LandChatSend: "the Chat send lands on intervals.icu",
};

export const step = (action: string) => STEP[action] ?? action;
