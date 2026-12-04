// View for /statechart: Activity review FTP panel controller and wiring.
type Vars = Record<string, unknown>;

export const title = "Activity review FTP panel controller and store wiring";

export const state = (v: Vars) => ({
  View: v.view === "activity-review" ? "Activity review" : "Other page",
  Sheet: v.panelOpen === true ? `Open (${String(v.panelKind)})` : `Closed (${String(v.panelKind)})`,
  "Shown FTP":
    v.panelKind === "ready"
      ? `v${String(v.panelVer)} (proposal: ${String(v.panelProposal)})`
      : String(v.panelKind),
  "Coach FTP": `v${String(v.coachVer)} (proposal: ${String(v.coachProposal)})`,
  Answer: v.panelBusy === true ? "In flight" : `Idle (notice: ${String(v.panelNotice)})`,
});

const STEP: Record<string, string> = {
  EnterActivityReview: "you open Activity review (runs controller.open + ftp.load)",
  LeaveActivityReview: "you switch away from Activity review",
  CoachFtpChangesExternally: "coach FTP or proposal reason updates externally",
  OpenFtpSheet: "you open the FTP sheet (ftp.open)",
  CloseFtpSheet: "you close the FTP sheet (ftp.close)",
  BackgroundTriggerFtpLoad: "laps, file check, or ride decision triggers ftp.load",
  LoadResolvesOk: "an in-flight ftp.load response lands",
  LoadResolvesFailed: "an in-flight ftp.load fails",
  StartFtpAnswer: "you confirm or answer the FTP proposal (ftp.answer)",
  AnswerResolvesWritten: "ftp.answer finishes writing the new FTP",
  AnswerResolvesFailed: "ftp.answer fails",
};

export const step = (action: string) => STEP[action] ?? action;
