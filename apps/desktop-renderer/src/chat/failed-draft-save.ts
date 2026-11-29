import type { DesktopCoachClient } from "../coach-client";
import { DESKTOP_CHAT_ID } from "../turn-state";
import { CHAT_DRAFT_SAVE_FAILURE_COPY } from "./controller-helpers";

export interface FailedDraftSaveTracker {
  error(): string | null;
  record(text: string, revision: number): void;
  clear(): void;
  clearThrough(revision: number): void;
  retryTextFor(currentRevision: number): string | undefined;
}

export function createFailedDraftSaveTracker(): FailedDraftSaveTracker {
  let failed: { readonly text: string; readonly revision: number } | undefined;
  return {
    error: () => (failed === undefined ? null : CHAT_DRAFT_SAVE_FAILURE_COPY),
    record: (text, revision) => {
      failed = { text, revision };
    },
    clear: () => {
      failed = undefined;
    },
    clearThrough: (revision) => {
      if ((failed?.revision ?? Infinity) <= revision) failed = undefined;
    },
    retryTextFor: (currentRevision) =>
      failed?.revision === currentRevision ? failed.text : undefined,
  };
}

export function sendStopRequest(
  client: DesktopCoachClient,
  turnId: string,
  onFailure: () => void,
): void {
  void client.call("stopChat", { chatId: DESKTOP_CHAT_ID, turnId }).then(undefined, () => {
    console.error("desktop-chat-stop-chat-failed");
    onFailure();
  });
}
