// View for /statechart: one saved workout set while the coach prepares it.
type Vars = Record<string, unknown>;

const STATE_LABEL: Record<string, string> = {
  none: "No workout set",
  staged: "Set staged (turn still running)",
  incomplete: "Two proposals in one turn (turn still running)",
  "review-ready": "Card ready to send",
  "retry-ready": "Card sent in part",
  abandoned: "Set abandoned",
  completed: "All workouts sent",
  canceled: "Card closed",
};

const CARD_LABEL: Record<string, string> = {
  none: "None",
  ready: "Ready to send",
  part: "Sent in part",
};

export const title =
  "A workout set while the coach prepares it, and what a failed revision restores";

export const state = (v: Vars) => ({
  "Saved set": `${STATE_LABEL[String(v.recState)] ?? String(v.recState)} (receipts ${String(v.finished)})`,
  "Card to go back to": v.priorKind === "none" ? "None" : "Ready to send",
  "Card on the screen": CARD_LABEL[String(v.card)] ?? String(v.card),
  "Really in the calendar": String(v.sent),
});

const STEP: Record<string, string> = {
  PrepareComplete: "coach prepares a new complete set",
  PrepareReviseOrReplace: "coach stages a revision over the open card",
  PrepareDuplicateInTurn: "coach submits a second proposal in the same turn",
  SettleTurnCommit: "the turn is saved and the staged set becomes the card",
  SettleTurnAbandon: "the turn fails and the staged set is rolled back",
  CrashRecoverStaged: "the app stops in the turn and the next start rolls the staged set back",
  CardSent: "athlete sends the card and every workout is saved",
  CardSentInPart: "athlete sends the card and only a part is saved",
  CardClosed: "athlete closes the card, or a new set closes an expired one",
  HistoryDeleted: "athlete deletes the history and the set is abandoned",
};

export const step = (action: string) => STEP[action] ?? action;
