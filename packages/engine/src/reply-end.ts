import type { FinishReason } from "ai";
import type { GenerateResult } from "./sport.js";

export interface StreamEnd {
  readonly reason: FinishReason;
  readonly rawReason: string | undefined;
  readonly endMark: boolean | undefined;
}

export type ReplyEnd = "finished" | "tool-step" | "cut" | "empty" | "failed";

const REASONS_OF_A_BROKEN_STREAM: ReadonlySet<string> = new Set([
  "network_error",
  "sensitive",
  "model_context_window_exceeded",
  "insufficient_system_resource",
]);

export function streamBroke({ reason, rawReason, endMark }: StreamEnd): boolean {
  if (reason !== "other" && reason !== "error") return false;
  return rawReason === undefined
    ? reason === "other" && endMark === false
    : REASONS_OF_A_BROKEN_STREAM.has(rawReason);
}

export function replyEnd(
  reply: StreamEnd & { readonly text: string; readonly textBefore: string },
): ReplyEnd {
  const { reason, text, textBefore } = reply;
  const isEmpty = text.trim() === "";
  if (streamBroke(reply)) return isEmpty && textBefore.trim() === "" ? "failed" : "cut";
  if (reason === "error") return "failed";
  if (isEmpty) return "empty";
  if (reason === "tool-calls") return "tool-step";
  return reason === "length" || reason === "content-filter" ? "cut" : "finished";
}

export function reachedStepLimit(
  { finishReason, steps }: Pick<GenerateResult, "finishReason" | "steps">,
  maxSteps: number,
): boolean {
  return (
    finishReason === "tool-calls" && Number.isFinite(maxSteps) && (steps ?? maxSteps) >= maxSteps
  );
}

export class ReplyCutError extends Error {
  constructor(readonly text: string) {
    super("The reply ended before it was finished.");
    this.name = "ReplyCutError";
  }
}

export class EmptyReplyError extends Error {
  constructor() {
    super("The AI ended its reply without a text.");
    this.name = "EmptyReplyError";
  }
}

export function requireWholeReply(
  step: Pick<GenerateResult, "finishReason" | "rawFinishReason" | "endMark">,
  text: string,
  textBefore: string,
): void {
  const { finishReason: reason, rawFinishReason: rawReason, endMark } = step;
  const end = replyEnd({ reason, rawReason, endMark, text, textBefore });
  if (end === "cut") throw new ReplyCutError(text);
  if (end === "failed") throw new EmptyReplyError();
}
