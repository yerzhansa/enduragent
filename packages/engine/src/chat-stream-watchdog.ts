import type { ChatStreamTimeouts } from "./host-ports.js";
import type { ModelStreamActivity } from "./sport.js";

const DEFAULT_CHAT_WORKING_MS = 180_000;
export const DEFAULT_CHAT_STREAM_TIMEOUTS: ChatStreamTimeouts = {
  ttftMs: 60_000,
  interChunkMs: 60_000,
  workingMs: DEFAULT_CHAT_WORKING_MS,
};

type ChatStreamTimeoutCode =
  | "CHAT_TTFT_TIMEOUT"
  | "CHAT_INTER_CHUNK_TIMEOUT"
  | "CHAT_WORKING_TIMEOUT";

class ChatStreamTimeoutError extends Error {
  readonly code: ChatStreamTimeoutCode;

  constructor(code: ChatStreamTimeoutCode) {
    super(code);
    this.name = "TimeoutError";
    this.code = code;
  }
}

export interface ChatStreamWatchdog {
  readonly signal: AbortSignal;
  readonly error: ChatStreamTimeoutError | undefined;
  textDelta(delta: string): void;
  activity(activity: ModelStreamActivity): void;
  alive(): void;
  clear(): void;
}

export function createChatStreamWatchdog(timeouts: ChatStreamTimeouts): ChatStreamWatchdog {
  const controller = new AbortController();
  const activeToolIds = new Set<string>();
  const workingMs = timeouts.workingMs ?? DEFAULT_CHAT_WORKING_MS;
  let observedText = false;
  let openWork = 0;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let workingTimer: ReturnType<typeof setTimeout> | undefined;
  let error: ChatStreamTimeoutError | undefined;

  const expire = (code: ChatStreamTimeoutCode): void => {
    error = new ChatStreamTimeoutError(code);
    controller.abort(error);
  };
  const disarmSilence = (): void => {
    if (silenceTimer !== undefined) clearTimeout(silenceTimer);
    silenceTimer = undefined;
  };
  const disarm = (): void => {
    disarmSilence();
    if (workingTimer !== undefined) clearTimeout(workingTimer);
    workingTimer = undefined;
  };
  const waitingOnProvider = (): boolean => activeToolIds.size === 0 && !controller.signal.aborted;
  const armSilence = (): void => {
    disarmSilence();
    if (!waitingOnProvider() || openWork > 0) return;
    silenceTimer = setTimeout(
      () => expire(observedText ? "CHAT_INTER_CHUNK_TIMEOUT" : "CHAT_TTFT_TIMEOUT"),
      observedText ? timeouts.interChunkMs : timeouts.ttftMs,
    );
  };
  const progressed = (): void => {
    disarm();
    if (!waitingOnProvider()) return;
    workingTimer = setTimeout(() => expire("CHAT_WORKING_TIMEOUT"), workingMs);
    armSilence();
  };

  progressed();
  return {
    signal: controller.signal,
    get error() {
      return error;
    },
    textDelta(delta) {
      if (delta !== "") observedText = true;
      progressed();
    },
    activity(activity) {
      if (activity.type === "tool_start") {
        activeToolIds.add(activity.toolCallId);
        openWork = 0;
        disarm();
        return;
      }
      if (activity.type === "tool_end") {
        if (activeToolIds.delete(activity.toolCallId) && activeToolIds.size === 0) progressed();
        return;
      }
      if (activity.type === "working_start") openWork++;
      if (activity.type === "working_end") openWork = Math.max(0, openWork - 1);
      progressed();
    },
    alive: armSilence,
    clear: disarm,
  };
}

export function validateChatStreamTimeouts(timeouts: ChatStreamTimeouts): ChatStreamTimeouts {
  for (const field of ["ttftMs", "interChunkMs", "workingMs"] as const) {
    const value = timeouts[field];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
      throw new TypeError(`chatStreamTimeouts.${field} must be a finite positive integer`);
    }
  }
  return timeouts;
}
