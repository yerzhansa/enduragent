// View for /statechart: the memory flush watermark (flushed_through_seq) through compaction, turns, Delete history and restarts.
type Vars = Record<string, any>;

export const title = "Memory flush watermark: compaction flushes, aborts, Delete history and restarts";

const NEEDS_FLUSH = new Set(["pending", "migratedCur", "model", "liveNoModel"]);
const truthy = (value: unknown): boolean => value === true || value === "TRUE";

const memory = (v: Vars): string => {
  const flushed = Number(v.db.flushed);
  const unread = Object.entries(v.db.ent as Record<string, Vars>).filter(
    ([seq, entry]) => NEEDS_FLUSH.has(entry.kind) && !truthy(v.db.mem[seq].seen),
  );
  if (unread.some(([seq]) => Number(seq) <= flushed)) return "a turn passed over by the watermark";
  const ahead = Object.entries(v.db.mem as Record<string, Vars>).some(
    ([seq, mem]) => mem.wrote !== "no" && Number(seq) > flushed && NEEDS_FLUSH.has(v.db.ent[seq].kind),
  );
  if (ahead) return "memory written past the watermark";
  return unread.length > 0 ? "turns waiting for a flush" : "memory up to date";
};

export const state = (v: Vars) => {
  if (v.run.job === "choosing") return "Choosing the next part to flush";
  if (v.run.job === "flushing") return "Flush running, nothing written yet";
  if (v.run.job === "wrote") return "Flush wrote memory, watermark not moved yet";
  if (v.run.job === "summarizing") return "Summarizing the range";
  return `${v.run.turn === "running" ? "Coach replying" : "Idle"}, ${memory(v)}`;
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

const STEP: Record<string, string> = {
  NewDay: "a new day renews the daily budget",
  CoachChanges: "you change the coach or the AI",
  Restart: "the daemon is killed and starts again",
  JobStarts: "compaction chooses its range",
  PartStarts: "compaction reads the next part to flush",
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
