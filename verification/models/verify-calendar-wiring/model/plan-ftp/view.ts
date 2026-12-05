// View for /statechart: Plan creation FTP question refresh on sync and Edit answers.
type Vars = Record<string, unknown>;

const STAGE: Record<string, string> = {
  none: "No Plan creation active",
  "open-ftp": "FTP question is open",
  "answered-other": "FTP answered; on a later step",
};

export const title = "Plan creation FTP question refresh on sync and Edit answers";

export const state = (v: Vars) => ({
  "Plan creation":
    v.editingFtp === true
      ? "Editing earlier FTP answer"
      : (STAGE[String(v.pcStage)] ?? String(v.pcStage)),
  "Coach FTP": v.coachFtp === 2 ? "Synced (new FTP)" : "Initial FTP",
  "Shown FTP":
    v.shownFtp === 0
      ? "None"
      : v.shownFtp === v.coachFtp
        ? "Matches latest sync"
        : "Stale (pre-sync FTP)",
  Refresh: v.loadInFlight === 0 ? "Idle" : "Reloading Plan creation",
});

const STEP: Record<string, string> = {
  StartPlanCreationAtFtp: "Plan creation reaches the FTP question",
  AnswerFtpQuestion: "you answer the FTP question and move on",
  PressEditFtp: "you press Edit on your FTP answer",
  CancelEditFtp: "you cancel editing the FTP answer",
  SubmitEditedFtp: "you submit the edited FTP answer",
  SyncUpdatesFtp: "a sync finishes with a new FTP from intervals.icu",
  RefreshLoadResolves: "the Plan creation reload lands",
};

export const step = (action: string) => STEP[action] ?? action;
