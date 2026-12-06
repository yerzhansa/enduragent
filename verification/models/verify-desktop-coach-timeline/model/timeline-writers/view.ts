// View for /statechart: the desktop Coach timeline's writers around the move into SQLite and Delete history.
type Vars = Record<string, any>;

export const title = "Coach timeline writers: the move, Delete history, cards and compaction";

const covered = (v: Vars): boolean => {
  const erasure = v.db.erasure;
  if (erasure.exists !== "TRUE" && erasure.exists !== true) return false;
  return Object.entries(v.db.ent as Record<string, Vars>).some(
    ([id, entry]) =>
      entry.st === "present" &&
      Number(entry.seq) <= Number(erasure.through) &&
      (erasure.scope === "everything" || entry.day === "old") &&
      !(id === "card" && (erasure.keepCard === true || erasure.keepCard === "TRUE")),
  );
};

const truthy = (value: unknown): boolean => value === true || value === "TRUE";

export const state = (v: Vars) => {
  if (v.run.up === "down") return "Daemon down after the start failed";
  if (["eraseFiles", "eraseCommit", "retry"].includes(v.run.imp)) return "Finishing an erase before the move";
  if (v.run.imp !== "idle") return "Moving the history";
  if (["recorded", "files", "retry"].includes(v.run.del)) return "Erasing history";
  if (v.run.del !== "idle") return "Delete waiting for writers";
  if (truthy(v.db.erasure.exists) && (truthy(v.db.legacy) || covered(v))) return "Erase left unfinished";
  if (v.db.migration === "pending") return "Move not started";
  if (v.db.migration === "failed") return "Move failed";
  return "Timeline ready";
};

export const group = (v: Vars) => {
  if (v.run.up === "down") return "down";
  if (v.run.imp !== "idle" || v.run.del !== "idle") return "paused";
  if (truthy(v.db.erasure.exists) && (truthy(v.db.legacy) || covered(v))) return "unfinished";
  return v.db.migration === "done" ? "ready" : "moving";
};

export const colors = {
  moving: "yellow",
  paused: "blue",
  unfinished: "orange",
  ready: "teal",
  down: "pink",
};

const STEP: Record<string, string> = {
  DayPasses: "a day passes",
  Restart: "the daemon dies and starts again",
  StartupMoveBegins: "the app starts and begins the move",
  TryAgain: "you tap Try again",
  ImportTakesLock: "the move takes the chat lock",
  ImportWritersSettled: "running cards and compaction finish",
  ImportErasesFiles: "the old chat files are deleted",
  ImportCommitsErase: "the unfinished erase commits",
  ImportEraseThrows: "deleting fails",
  ImportMoves: "the move ends",
  ImportReleases: "cards and compaction resume",
  DeleteRequested: "you confirm Delete history",
  DeleteTakesLock: "Delete takes the chat lock",
  DeleteRecordsErasure: "the erase is recorded",
  DeleteErasesFiles: "the old chat files are deleted",
  DeleteEraseThrows: "deleting fails",
  DeleteCommitsErase: "the erase commits",
  TurnStarts: "you send a message",
  TurnTakesLock: "the reply takes the chat lock",
  TurnCommits: "the coach replies",
  CardWriteAsked: "a card is posted, resolved or answered",
  CardWriteEnters: "the card write starts",
  CardChecksMove: "the card write checks the move",
  CardChecksPosted: "the answer checks its card",
  CardInserts: "the card or receipt is saved",
  CompactionFires: "compaction starts",
  CompactionFlushes: "compaction saves memory",
  CompactionCommits: "compaction saves a summary",
  CompactionStopsOnAbort: "compaction stops",
};

export const step = (action: string) => (action in STEP ? STEP[action] : action);
