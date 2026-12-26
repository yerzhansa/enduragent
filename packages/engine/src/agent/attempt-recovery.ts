export const WINDOW_EXCEEDED_FINISH_MESSAGE =
  "Provider reported the context window was exceeded on a successful finish";

const RESUMABLE_AFTER_TEXT: ReadonlySet<string> = new Set(["timeout", "network", "server_error"]);

export type AttemptRecovery = "stop" | "start-again" | "retry";

function isStalledWhileWorking(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === "CHAT_WORKING_TIMEOUT";
}

function isWindowExceededFinishOverflow(err: unknown): boolean {
  return (
    err instanceof Error &&
    err.name === "ContextOverflowError" &&
    err.message === WINDOW_EXCEEDED_FINISH_MESSAGE
  );
}

export function recoveryAfterFailedAttempt(
  err: unknown,
  failure: string,
  observedText: boolean,
): AttemptRecovery {
  if (isStalledWhileWorking(err)) return "stop";
  if (!observedText || isWindowExceededFinishOverflow(err)) return "retry";
  return RESUMABLE_AFTER_TEXT.has(failure) ? "start-again" : "stop";
}
