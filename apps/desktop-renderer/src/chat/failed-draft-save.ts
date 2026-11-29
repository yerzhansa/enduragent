import type { ChatAttachmentComposerReadModel } from "@enduragent/coach-contract";
import type { DesktopCoachClientProvider } from "../coach-client";
import { DESKTOP_CHAT_ID } from "../turn-state";
import { CHAT_DRAFT_SAVE_FAILURE_COPY } from "./controller-helpers";

export interface AttachmentWriteOwnership {
  readonly generation: number;
  readonly token: number;
}

export interface AttachmentDraftSaver {
  error(): string | null;
  revision(): number;
  pendingTask(): Promise<void>;
  save(text: string): void;
  clear(): void;
  clearThrough(revision: number): void;
  dispose(): void;
}

export function createAttachmentDraftSaver(input: {
  readonly clients: DesktopCoachClientProvider;
  readonly beginWrite: () => AttachmentWriteOwnership | null;
  readonly finishWrite: (token: number) => void;
  readonly claimSurface: () => number;
  readonly generationIsCurrent: (generation: number) => boolean;
  readonly surfaceIsCurrent: (generation: number, surfaceRevision: number) => boolean;
  readonly canRetryOnReconnect: () => boolean;
  readonly onSurfaceSaved: (surface: ChatAttachmentComposerReadModel) => void;
  readonly render: () => void;
}): AttachmentDraftSaver {
  let textRevision = 0;
  let saveTask: Promise<void> = Promise.resolve();
  let failed: { readonly text: string; readonly revision: number; retrying: boolean } | undefined;

  const cancelRetry = (revision: number): void => {
    if (failed?.revision === revision) failed.retrying = false;
  };

  const enqueueSave = (text: string, retryRevision?: number): void => {
    const ownership = input.beginWrite();
    if (ownership === null) {
      if (retryRevision !== undefined) cancelRetry(retryRevision);
      return;
    }
    const revision = retryRevision ?? ++textRevision;
    let surfaceRevision = -1;
    const task = saveTask
      .then(async () => {
        if (
          retryRevision !== undefined &&
          (!input.canRetryOnReconnect() ||
            !input.generationIsCurrent(ownership.generation) ||
            revision !== textRevision)
        ) {
          cancelRetry(retryRevision);
          return;
        }
        try {
          const client = await input.clients.getClient();
          surfaceRevision = input.claimSurface();
          const surface = await client.call("saveChatAttachmentDraftText", {
            chatId: DESKTOP_CHAT_ID,
            text,
          });
          if (!input.generationIsCurrent(ownership.generation) || revision !== textRevision) {
            if (retryRevision !== undefined) cancelRetry(retryRevision);
            return;
          }
          if (input.surfaceIsCurrent(ownership.generation, surfaceRevision)) {
            input.onSurfaceSaved(surface);
          }
          failed = undefined;
          input.render();
        } catch {
          if (!input.generationIsCurrent(ownership.generation) || revision !== textRevision) {
            if (retryRevision !== undefined) cancelRetry(retryRevision);
            return;
          }
          failed = { text, revision, retrying: false };
          input.render();
        }
      })
      .finally(() => {
        input.finishWrite(ownership.token);
      });
    saveTask = task;
  };

  const stopFollowingConnections = input.clients.onConnectionOpen(() => {
    if (!input.canRetryOnReconnect()) return;
    if (failed === undefined || failed.retrying || failed.revision !== textRevision) return;
    failed.retrying = true;
    enqueueSave(failed.text, failed.revision);
  });

  return {
    error: () => (failed === undefined ? null : CHAT_DRAFT_SAVE_FAILURE_COPY),
    revision: () => textRevision,
    pendingTask: () => saveTask,
    save: (text) => enqueueSave(text),
    clear: () => {
      failed = undefined;
    },
    clearThrough: (revision) => {
      if ((failed?.revision ?? Infinity) <= revision) failed = undefined;
    },
    dispose: () => {
      stopFollowingConnections();
      failed = undefined;
      textRevision += 1;
    },
  };
}
