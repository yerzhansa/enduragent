// View for /statechart: Plan creation FTP freshness across syncs, on the steps and the Draft's FTP chip.
type Vars = Record<string, unknown>;

const STAGE: Record<string, string> = {
  none: "No Plan creation open",
  step: "Goal, Week or Limits step",
  draft: "Draft with its FTP chip",
};

const ftp = (shown: unknown, coach: unknown): string =>
  shown === 0 ? "None" : shown === coach ? "Matches latest sync" : "Stale (pre-sync FTP)";

export const title = "Plan creation FTP freshness on the steps and the Draft's FTP chip";

export const state = (v: Vars) => ({
  "Plan creation": STAGE[String(v.stage)] ?? String(v.stage),
  "FTP popover": v.popoverOpen === true ? "Open" : "Closed",
  "Coach FTP": v.coachFtp === 2 ? "Synced (new FTP)" : "Initial FTP",
  "Card FTP": ftp(v.shownFtp, v.coachFtp),
  "FTP chip": ftp(v.chipFtp, v.coachFtp),
  Refresh: v.loadInFlight === 0 ? "Idle" : "Reloading Plan creation",
});

const STEP: Record<string, string> = {
  StartPlanCreation: "you start making a new Plan",
  ReachDraft: "you finish the last step and the Draft shows",
  OpenFtpChip: "you open the FTP chip",
  CloseFtpChip: "you close the FTP chip",
  PickFtpInPopover: "you pick an FTP in the chip's popover",
  CloseCreation: "you discard or activate",
  SyncUpdatesFtp: "a sync finishes with a new FTP from intervals.icu",
  RefreshLoadResolves: "the Plan creation reload lands",
};

export const step = (action: string) => STEP[action] ?? action;
