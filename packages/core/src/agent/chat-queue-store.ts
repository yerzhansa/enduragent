import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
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
  CHAT_ATTACHMENT_LIMITS,
  ChatQueueHoldSchema,
  ChatQueueSnapshotSchema,
  type AiFailedHold,
  type ChatQueueHold,
  type ChatQueueSnapshot,
  type QueuedChatMessage,
} from "@enduragent/coach-contract";
import { z } from "zod";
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

const LegacyStoredItemSchema = z
  .object({
    queuedMessageId: z.string().min(1),
    submissionId: z.string().min(1),
    text: z.string().refine((value) => /\S/u.test(value)),
    kind: z.enum(["ordinary", "slash-command"]),
  })
  .strict();

const storedItemShape = {
  queuedMessageId: z.string().min(1),
  submissionId: z.string().min(1),
  messageId: z.string().min(1),
  text: z.string(),
  kind: z.enum(["ordinary", "slash-command"]),
  attachmentIds: z.array(z.string().min(1)).max(CHAT_ATTACHMENT_LIMITS.attachmentsPerMessage),
};

function validateStoredItem(
  value: {
    readonly text: string;
    readonly kind: "ordinary" | "slash-command";
    readonly attachmentIds: readonly string[];
  },
  context: z.RefinementCtx,
): void {
  if (!/\S/u.test(value.text) && value.attachmentIds.length === 0) {
    context.addIssue({ code: "custom", path: ["text"], message: "queued item is empty" });
  }
  if (new Set(value.attachmentIds).size !== value.attachmentIds.length) {
    context.addIssue({
      code: "custom",
      path: ["attachmentIds"],
      message: "attachment ids must be unique",
    });
  }
  if (value.kind === "slash-command" && value.attachmentIds.length !== 0) {
    context.addIssue({
      code: "custom",
      path: ["attachmentIds"],
      message: "slash commands are text-only",
    });
  }
}

const StoredItemV2Schema = z.object(storedItemShape).strict().superRefine(validateStoredItem);

const StoredItemSchema = z
  .object({ ...storedItemShape, sentRecorded: z.literal(true).optional() })
  .strict()
  .superRefine(validateStoredItem);

const StoredClaimSchema = z
  .object({
    claimId: z.string().min(1),
    queuedMessageIds: z.array(z.string().min(1)).min(1),
    turnId: z.string().min(1),
    status: z.enum(["claimed", "retry-required"]),
  })
  .strict();

function validateQueueHead(
  value: {
    readonly items: readonly { readonly queuedMessageId: string; readonly submissionId: string }[];
    readonly claim?: z.infer<typeof StoredClaimSchema>;
  },
  context: z.RefinementCtx,
): void {
  const ids = value.items.map((item) => item.queuedMessageId);
  const submissions = value.items.map((item) => item.submissionId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "duplicate queue ids" });
  }
  if (new Set(submissions).size !== submissions.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "duplicate submissions" });
  }
  if (
    value.claim !== undefined &&
    (value.claim.queuedMessageIds.length > ids.length ||
      value.claim.queuedMessageIds.some((id, index) => id !== ids[index]))
  ) {
    context.addIssue({ code: "custom", path: ["claim"], message: "claim is not queue head" });
  }
}

const LegacyStoredQueueSchema = z
  .object({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    items: z.array(LegacyStoredItemSchema),
    claim: StoredClaimSchema.optional(),
  })
  .strict()
  .superRefine(validateQueueHead);

function validateMessageIds(
  value: { readonly items: readonly { readonly messageId: string }[] },
  context: z.RefinementCtx,
): void {
  const messageIds = value.items.map((item) => item.messageId);
  if (new Set(messageIds).size !== messageIds.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "duplicate message ids" });
  }
}

const StoredQueueV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    revision: z.number().int().nonnegative(),
    items: z.array(StoredItemV2Schema),
    claim: StoredClaimSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    validateQueueHead(value, context);
    validateMessageIds(value, context);
  });

const StoredQueueSchema = z
  .object({
    schemaVersion: z.literal(3),
    revision: z.number().int().nonnegative(),
    items: z.array(StoredItemSchema),
    claim: StoredClaimSchema.optional(),
    hold: ChatQueueHoldSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    validateQueueHead(value, context);
    validateMessageIds(value, context);
    if (value.hold !== undefined && (value.items.length === 0 || value.claim !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["hold"],
        message: "a hold needs waiting items and no claim",
      });
    }
  });

type StoredQueue = z.infer<typeof StoredQueueSchema>;
type StoredClaim = z.infer<typeof StoredClaimSchema>;

export interface ChatQueueStoreHooks {
  readonly afterFileOpen?: (path: string, descriptor: number) => void;
  readonly afterFileRead?: (path: string, descriptor: number) => void;
}

function emptyQueue(): StoredQueue {
  return { schemaVersion: 3, revision: 0, items: [] };
}

const KNOWN_HOLD_KINDS: ReadonlySet<string> = new Set(
  ChatQueueHoldSchema.options.map((option) => option.shape.kind.value),
);

function withoutUnknownHold(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("hold" in value)) return value;
  const { hold, ...rest } = value;
  const kind = typeof hold === "object" && hold !== null && "kind" in hold ? hold.kind : null;
  return typeof kind === "string" && !KNOWN_HOLD_KINDS.has(kind) ? rest : value;
}

function parseStoredQueue(stored: unknown): StoredQueue {
  const value = withoutUnknownHold(stored);
  const current = StoredQueueSchema.safeParse(value);
  if (current.success) return current.data;
  const previous = StoredQueueV2Schema.safeParse(value);
  if (previous.success) {
    return StoredQueueSchema.parse({
      ...previous.data,
      schemaVersion: 3,
      items: previous.data.items.map((item) => ({ ...item, sentRecorded: true })),
    });
  }
  const legacy = LegacyStoredQueueSchema.parse(value);
  return StoredQueueSchema.parse({
    schemaVersion: 3,
    revision: legacy.revision,
    items: legacy.items.map((item) => ({
      ...item,
      messageId: item.queuedMessageId,
      attachmentIds: [],
      sentRecorded: true,
    })),
    ...(legacy.claim === undefined ? {} : { claim: legacy.claim }),
  });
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
    const claimed = new Set(state.claim.queuedMessageIds);
    const items = state.items.filter((item) => !claimed.has(item.queuedMessageId));
    state.claim.queuedMessageIds.forEach((id) => this.freshIds.delete(id));
    return this.commit(chatId, { schemaVersion: 3, revision: state.revision + 1, items });
  }

  setHold(chatId: string, hold: ChatQueueHold | null): ChatQueueSnapshot {
    const state = this.read(chatId);
    if (isDeepStrictEqual(state.hold ?? null, hold)) return this.snapshot(state);
    if (hold !== null && (state.items.length === 0 || state.claim !== undefined)) {
      return this.snapshot(state);
    }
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
    return this.commit(chatId, { schemaVersion: 3, revision: state.revision + 1, items: [] });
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

  private snapshot(state: StoredQueue): ChatQueueSnapshot {
    const items: QueuedChatMessage[] = state.items.map(
      ({ sentRecorded: _sentRecorded, ...item }, position) => ({
        ...item,
        position,
        restored: !this.freshIds.has(item.queuedMessageId),
      }),
    );
    return ChatQueueSnapshotSchema.parse({
      schemaVersion: 1,
      revision: state.revision,
      items,
      ...(state.claim?.status === "retry-required" ? { retryRequired: state.claim } : {}),
      ...(state.hold === undefined ? {} : { hold: state.hold }),
    });
  }

  private read(chatId: string): StoredQueue {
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
      let parsed: StoredQueue;
      try {
        parsed = parseStoredQueue(JSON.parse(contents));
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

  private commit(chatId: string, state: StoredQueue): ChatQueueSnapshot {
    const parsed = StoredQueueSchema.parse(state);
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
      return this.snapshot(parsed);
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor);
      rmSync(temporary, { force: true });
      throw error;
    }
  }
}
