import type { TurnEvent } from "@enduragent/coach-contract";
import type { CoachCliTerminal } from "./repl.js";

export interface UnfinishedReply {
  readonly text: string;
  readonly notice: string;
}

export interface UnfinishedReplyReader {
  readonly onEvent: (event: TurnEvent) => void;
  readonly read: () => UnfinishedReply | undefined;
}

const NAMES_A_SAVED_NOTE: ReadonlySet<string | undefined> = new Set([
  "coach.error.noteSaved",
  "coach.error.noteSavedReplyCut",
]);

export function createUnfinishedReplyReader(): UnfinishedReplyReader {
  let text = "";
  let failure: Extract<TurnEvent, { type: "error" }> | undefined;
  return {
    onEvent(event) {
      if (event.type === "text-reset") text = "";
      if (event.type === "text_delta") text += event.delta;
      if (event.type === "error") failure = event;
    },
    read() {
      if (failure === undefined) return undefined;
      const leftNothing = text.trim() === "" && !NAMES_A_SAVED_NOTE.has(failure.message?.key);
      return leftNothing ? undefined : { text, notice: failure.athleteMessage };
    },
  };
}

export function printUnfinishedReply(
  { text, notice }: UnfinishedReply,
  { stdout, stderr }: Pick<CoachCliTerminal, "stdout" | "stderr">,
): void {
  if (text.trim() !== "") stdout.write(`${text}\n`);
  stderr.write(`${notice}\n`);
}
