import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ChatQueueSnapshotSchema,
  type AiFailedHold,
  type ChatQueueHold,
  type ChatQueueSnapshot,
  type QueuedChatMessage,
} from "@enduragent/coach-contract";
import {
  assertWindowsPrivateDirectoryStable,
  assertWindowsPrivateFileBinding,
  assertWindowsPrivateFileMetadata,
  assertWindowsPrivatePathRead,
  bindWindowsPrivateDirectory,
  classifyWindowsPrivatePathFailure,
  sameWindowsPrivatePathIdentity,
  windowsPrivatePathIdentity,
  type WindowsPrivateDirectoryBinding,
} from "../io/windows-private-path-policy.js";
import {
  canHold,
  ChatQueueRecordSchema,
  parseChatQueueRecord,
  StoredItemSchema,
  versionOf,
  withoutClaim,
  type ChatQueueRecord,
  type StoredClaim,
} from "./chat-queue-record.js";

export interface ChatQueueStoreHooks {
  readonly afterFileOpen?: (path: string, descriptor: number) => void;
  readonly afterFileRead?: (path: string, descriptor: number) => void;
}

function emptyQueue(): ChatQueueRecord {
  return { schemaVersion: 3, revision: 0, items: [] };
}

function safeName(chatId: string): string {
  return `${createHash("sha256").update(chatId).digest("hex")}.json`;
}

export class ChatQueueStore {
  private readonly directory: string;
  private readonly windowsDirectoryBinding: WindowsPrivateDirectoryBinding | undefined;
  private readonly freshIds = new Set<string>();

  constructor(
    dataDir: string,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly hooks: ChatQueueStoreHooks = {},
  ) {
    this.directory = join(dataDir, "chat-queues");
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    } catch (error) {
      throw this.platform === "win32"
        ? classifyWindowsPrivatePathFailure("entry-check", error)
        : error;
    }
    if (this.platform === "win32") {
      this.windowsDirectoryBinding = bindWindowsPrivateDirectory(dataDir, this.directory);
      return;
    }
    this.windowsDirectoryBinding = undefined;
    const stats = lstatSync(this.directory);
    if (!stats.isDirectory() || stats.isSymbolicLink())
      throw new Error("Chat queue directory is unsafe.");
    if ((stats.mode & 0o7777) !== 0o700) {
      const descriptor = openSync(
        this.directory,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        fchmodSync(descriptor, 0o700);
        fsyncSync(descriptor);
      } finally {
        closeSync(descriptor);
      }
    }
  }

  get(chatId: string): ChatQueueSnapshot {
    return this.snapshot(this.read(chatId));
  }

  record(chatId: string): ChatQueueRecord {
    return this.read(chatId);
  }

  update(chatId: string, change: (record: ChatQueueRecord) => ChatQueueRecord): void {
    const state = this.read(chatId);
    const next = change(state);
    if (next !== state) this.commit(chatId, { ...next, revision: state.revision + 1 });
  }

  private windowsBinding(): WindowsPrivateDirectoryBinding {
    if (this.windowsDirectoryBinding === undefined)
      throw new Error("Chat queue directory is not bound.");
    return this.windowsDirectoryBinding;
  }

  enqueue(
    chatId: string,
    submissionId: string,
    text: string,
    queuedMessageId: string,
    messageId = queuedMessageId,
    attachmentIds: readonly string[] = [],
  ): ChatQueueSnapshot {
    const state = this.read(chatId);
    const duplicate = state.items.find((item) => item.submissionId === submissionId);
    if (duplicate !== undefined) return this.snapshot(state);
    const item = StoredItemSchema.parse({
      queuedMessageId,
      messageId,
      submissionId,
      text,
      kind: /^\s*\//u.test(text) ? ("slash-command" as const) : ("ordinary" as const),
      attachmentIds: [...attachmentIds],
    });
    this.freshIds.add(queuedMessageId);
    return this.commit(chatId, {
      ...state,
      revision: state.revision + 1,
      items: [...state.items, item],
    });
  }

  remove(chatId: string, queuedMessageId: string): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.claim?.queuedMessageIds.includes(queuedMessageId) === true) {
      throw new Error("A claimed queued message cannot be removed.");
    }
    const items = state.items.filter((item) => item.queuedMessageId !== queuedMessageId);
    if (items.length === state.items.length) return this.snapshot(state);
    this.freshIds.delete(queuedMessageId);
    const { hold, ...rest } = state;
    return this.commit(chatId, {
      ...rest,
      revision: state.revision + 1,
      items,
      ...(hold === undefined || items.length === 0 ? {} : { hold }),
    });
  }

  claim(chatId: string, claim: Omit<StoredClaim, "status">): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.claim !== undefined) throw new Error("The chat queue already has a claim.");
    if (state.hold !== undefined) throw new Error("The chat queue is on hold.");
    const actual = state.items
      .slice(0, claim.queuedMessageIds.length)
      .map((item) => item.queuedMessageId);
    if (actual.join("\u0000") !== claim.queuedMessageIds.join("\u0000")) {
      throw new Error("The queue head changed before it could be claimed.");
    }
    return this.commit(chatId, {
      ...state,
      revision: state.revision + 1,
      claim: { ...claim, status: "claimed" },
    });
  }

  complete(chatId: string, claimId: string): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.claim?.claimId !== claimId)
      throw new Error("The queue claim changed before completion.");
    state.claim.queuedMessageIds.forEach((id) => this.freshIds.delete(id));
    return this.commit(chatId, { ...withoutClaim(state), revision: state.revision + 1 });
  }

  setHold(chatId: string, hold: ChatQueueHold | null): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (isDeepStrictEqual(state.hold ?? null, hold)) return this.snapshot(state);
    if (hold !== null && !canHold(state)) return this.snapshot(state);
    const { hold: _previous, ...rest } = state;
    return this.commit(chatId, {
      ...rest,
      revision: state.revision + 1,
      ...(hold === null ? {} : { hold }),
    });
  }

  releaseWithHold(chatId: string, claimId: string, hold: AiFailedHold): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.claim?.claimId !== claimId)
      throw new Error("The queue claim changed before it was released.");
    const { claim: _claim, ...rest } = state;
    return this.commit(chatId, { ...rest, revision: state.revision + 1, hold });
  }

  markSent(chatId: string, claimId: string): number {
    const state = this.read(chatId);
    if (state.claim?.claimId !== claimId)
      throw new Error("The queue claim changed before it was sent.");
    const claimed = new Set(state.claim.queuedMessageIds);
    const unmarked = state.items.filter(
      (item) => claimed.has(item.queuedMessageId) && item.sentRecorded !== true,
    );
    if (unmarked.length === 0) return 0;
    this.commit(chatId, {
      ...state,
      items: state.items.map((item) =>
        claimed.has(item.queuedMessageId) ? { ...item, sentRecorded: true } : item,
      ),
    });
    return unmarked.length;
  }

  requireRetry(chatId: string, claimId: string): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.claim?.claimId !== claimId)
      throw new Error("The queue claim changed before recovery.");
    if (state.claim.status === "retry-required") return this.snapshot(state);
    return this.commit(chatId, {
      ...state,
      revision: state.revision + 1,
      claim: { ...state.claim, status: "retry-required" },
    });
  }

  retry(chatId: string, claimId: string, turnId: string): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.claim?.claimId !== claimId || state.claim.status !== "retry-required") {
      throw new Error("The recovery claim changed before retry.");
    }
    return this.commit(chatId, {
      ...state,
      revision: state.revision + 1,
      claim: { ...state.claim, turnId, status: "claimed" },
    });
  }

  clear(chatId: string): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.items.length === 0 && state.claim === undefined) return this.snapshot(state);
    state.items.forEach((item) => this.freshIds.delete(item.queuedMessageId));
    const { claim: _claim, hold: _hold, ...rest } = state;
    return this.commit(chatId, { ...rest, revision: state.revision + 1, items: [] });
  }

  reconcile(chatId: string, completedTurnIds: ReadonlySet<string>): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (state.claim === undefined) return this.snapshot(state);
    return completedTurnIds.has(state.claim.turnId)
      ? this.complete(chatId, state.claim.claimId)
      : state.claim.status === "claimed"
        ? this.requireRetry(chatId, state.claim.claimId)
        : this.snapshot(state);
  }

  getCompletedClaim(
    chatId: string,
    completedTurnIds: ReadonlySet<string>,
  ): { readonly turnId: string; readonly messageIds: readonly string[] } | null {
    const state = this.read(chatId);
    if (state.claim === undefined || !completedTurnIds.has(state.claim.turnId)) return null;
    const claimedIds = new Set(state.claim.queuedMessageIds);
    return {
      turnId: state.claim.turnId,
      messageIds: state.items
        .filter((item) => claimedIds.has(item.queuedMessageId))
        .map((item) => item.messageId),
    };
  }

  private snapshot(state: ChatQueueRecord): ChatQueueSnapshot {
    const messages = state.items.flatMap(({ kind, ...item }) =>
      kind === "option" ? [] : [{ ...item, kind }],
    );
    const items: QueuedChatMessage[] = messages.map(
      (
        { sentRecorded: _sent, answersQuestionId: _question, optionId: _option, ...item },
        position,
      ) => ({ ...item, position, restored: !this.freshIds.has(item.queuedMessageId) }),
    );
    const { refused: _refused, ...claim } = state.claim ?? { status: "claimed" };
    const stopped = claim.status === "retry-required" && state.items[0]?.kind !== "option";
    return ChatQueueSnapshotSchema.parse({
      schemaVersion: 1,
      revision: state.revision,
      items,
      ...(stopped ? { retryRequired: claim } : {}),
      ...(state.hold === undefined || items.length === 0 ? {} : { hold: state.hold }),
    });
  }

  private read(chatId: string): ChatQueueRecord {
    const path = join(this.directory, safeName(chatId));
    if (this.platform === "win32") {
      assertWindowsPrivateDirectoryStable(this.windowsBinding());
    }
    let descriptor: number;
    try {
      descriptor = openSync(
        path,
        constants.O_RDONLY | (this.platform === "win32" ? 0 : constants.O_NOFOLLOW),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        if (this.platform === "win32") {
          assertWindowsPrivateDirectoryStable(this.windowsBinding());
        }
        return emptyQueue();
      }
      throw error;
    }
    try {
      this.hooks.afterFileOpen?.(path, descriptor);
      const before = fstatSync(descriptor);
      if (
        !before.isFile() ||
        (this.platform !== "win32" && ((before.mode & 0o7777) !== 0o600 || before.nlink !== 1))
      ) {
        throw new Error("Chat queue file is unsafe.");
      }
      if (this.platform === "win32") {
        assertWindowsPrivateFileMetadata(before);
        assertWindowsPrivateFileBinding(
          this.windowsBinding(),
          path,
          windowsPrivatePathIdentity(before),
        );
      }
      const contents = readFileSync(descriptor, "utf8");
      this.hooks.afterFileRead?.(path, descriptor);
      let parsed: ChatQueueRecord;
      try {
        parsed = parseChatQueueRecord(JSON.parse(contents));
      } catch (error) {
        if (this.platform === "win32") {
          assertWindowsPrivatePathRead({
            bounded: true,
            identityStable: true,
            contentValid: false,
            authenticatedHomeBinding: true,
          });
        }
        throw error;
      }
      if (this.platform === "win32") {
        const after = fstatSync(descriptor);
        assertWindowsPrivateFileMetadata(after);
        const current = assertWindowsPrivateFileBinding(
          this.windowsBinding(),
          path,
          windowsPrivatePathIdentity(after),
        );
        assertWindowsPrivatePathRead({
          bounded: Number.isSafeInteger(before.size) && before.size >= 0,
          identityStable:
            sameWindowsPrivatePathIdentity(
              windowsPrivatePathIdentity(before),
              windowsPrivatePathIdentity(after),
            ) &&
            before.size === after.size &&
            before.size === current.size &&
            before.mtimeMs === after.mtimeMs &&
            before.mtimeMs === current.mtimeMs &&
            before.ctimeMs === after.ctimeMs &&
            before.ctimeMs === current.ctimeMs,
          contentValid: true,
          authenticatedHomeBinding: true,
        });
        assertWindowsPrivateDirectoryStable(this.windowsBinding());
      }
      return parsed;
    } finally {
      closeSync(descriptor);
    }
  }

  private commit(chatId: string, state: ChatQueueRecord): ChatQueueSnapshot {
    const parsed = ChatQueueRecordSchema.parse({ ...state, schemaVersion: versionOf(state) });
    const path = join(this.directory, safeName(chatId));
    const temporary = `${path}.${randomBytes(16).toString("hex")}.tmp`;
    let descriptor: number | undefined;
    try {
      if (this.platform === "win32") {
        assertWindowsPrivateDirectoryStable(this.windowsBinding());
      }
      descriptor = openSync(
        temporary,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
        0o600,
      );
      writeFileSync(descriptor, `${JSON.stringify(parsed)}\n`, "utf8");
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      if (this.platform === "win32") {
        const temporaryMetadata = lstatSync(temporary);
        assertWindowsPrivateFileMetadata(temporaryMetadata);
        assertWindowsPrivateFileBinding(
          this.windowsBinding(),
          temporary,
          windowsPrivatePathIdentity(temporaryMetadata),
        );
      }
      const copy = `${path}.v3`;
      if (parsed.schemaVersion > state.schemaVersion && existsSync(path)) copyFileSync(path, copy);
      renameSync(temporary, path);
      if (this.platform === "win32") {
        const targetMetadata = lstatSync(path);
        assertWindowsPrivateFileMetadata(targetMetadata);
        assertWindowsPrivateFileBinding(
          this.windowsBinding(),
          path,
          windowsPrivatePathIdentity(targetMetadata),
        );
        assertWindowsPrivateDirectoryStable(this.windowsBinding());
      } else {
        const directoryDescriptor = openSync(
          this.directory,
          constants.O_RDONLY | constants.O_DIRECTORY,
        );
        try {
          fsyncSync(directoryDescriptor);
        } finally {
          closeSync(directoryDescriptor);
        }
      }
      if (existsSync(copy)) this.checkAgainstCopy(chatId, parsed, path, copy);
      return this.snapshot(parsed);
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor);
      rmSync(temporary, { force: true });
      throw error;
    }
  }
  private checkAgainstCopy(
    chatId: string,
    written: ChatQueueRecord,
    path: string,
    copy: string,
  ): void {
    try {
      if (!isDeepStrictEqual(this.read(chatId), written)) {
        throw new Error("The new chat queue file does not match its items.");
      }
    } catch (error) {
      renameSync(copy, path);
      throw error;
    }
    rmSync(copy, { force: true });
  }
}
