// View for /statechart: the memory flush watermark (flushed_through_seq) through compaction, turns, Delete history and restarts.
type Vars = Record<string, any>;

export const title = "Memory flush watermark: compaction flushes, aborts, Delete history and restarts";

export const state = (v: Vars) => {
  if (v.run.job === "flushing") return "Flush running, nothing written yet";
  if (v.run.job === "wrote") return "Flush wrote memory, watermark not moved yet";
  if (v.run.job === "summarizing") return "Summarizing the range";
  return v.run.turn === "running" ? "Coach replying" : "Idle";
};

export const group = (v: Vars) => {
  if (v.run.job === "wrote") return "exposed";
  if (v.run.job !== "idle") return "compacting";
  return v.run.turn === "running" ? "turn" : "idle";
};

export const colors = {
  idle: "teal",
  turn: "blue",
  compacting: "yellow",
  exposed: "orange",
};

const STEP: Record<string, string | null> = {
  BudgetChanges: null,
  Restart: "the daemon is killed and starts again",
  JobStarts: "compaction reads what to flush",
  FlushWrites: "the flush saves its first memory line",
  FlushReturns: "the flush finishes and the watermark moves",
  FlushThrows: "the flush fails or is aborted",
  JobEnds: "the summary ends",
  TurnStarts: "you send a message",
  TurnFlushesInRam: "the reply flushes memory itself",
  TurnCommits: "the coach replies",
  DeleteHistory: "you delete history",
};

export const step = (action: string) => (action in STEP ? STEP[action] : action);
