import type { ModelMessage } from "ai";
import type { ChatStorePort, LoggerPort, MemoryStorePort } from "../host-ports.js";
import type { LLM } from "../llm.js";
import type { MemorySectionSpec } from "../sport.js";
import {
  archiveMessagesAfter,
  FLUSH_ZERO_WRITE_MIN_MESSAGES,
  runMemoryFlush,
  type MemoryFlushOutcome,
} from "./memory-flush.js";
import { withSessionLock } from "./session-lock.js";
import type { TurnBudget } from "./turn-budget.js";

const MAX_FLUSH_ATTEMPTS = 2;

export type MemoryFlushTrigger =
  | "stale-reset"
  | "explicit-reset"
  | "trim"
  | "pre-compaction"
  | "overflow-recovery"
  | "soft-threshold";

export interface FlushScope {
  readonly budget?: Pick<TurnBudget, "chargeGenerateCall">;
  readonly turnId?: string;
}

export interface ChatMemoryFlusherDeps {
  readonly llm: LLM;
  readonly memory: MemoryStorePort;
  readonly memorySections: readonly MemorySectionSpec[];
  readonly tz: string;
  readonly log: LoggerPort;
}

export class ChatMemoryFlusher {
  private readonly lastFlushMessageCount = new Map<string, number>();
  private readonly pendingFlushMessages = new Map<string, ModelMessage[]>();
  private readonly flushedTurnLines = new Map<
    string,
    { readonly turnId: string; readonly messageCount: number }
  >();

  constructor(private readonly deps: ChatMemoryFlusherDeps) {}

  flushedMessageCount(chatId: string): number {
    return this.lastFlushMessageCount.get(chatId) ?? 0;
  }

  pendingMessages(chatId: string): ModelMessage[] {
    return this.pendingFlushMessages.get(chatId) ?? [];
  }

  forget(chatId: string): void {
    this.lastFlushMessageCount.delete(chatId);
    this.flushedTurnLines.delete(chatId);
  }

  markTurnPersisted(chatId: string, turnId: string): void {
    const flushed = this.flushedTurnLines.get(chatId);
    this.flushedTurnLines.delete(chatId);
    if (flushed?.turnId === turnId) this.lastFlushMessageCount.set(chatId, flushed.messageCount);
  }

  recoverResetArchive(
    chatId: string,
    turnId: string,
    store: Pick<ChatStorePort, "loadUnflushedResetArchive" | "markResetArchiveFlushed">,
  ): boolean {
    const unflushed = store.loadUnflushedResetArchive(chatId);
    const ramPending = this.pendingMessages(chatId);
    if (unflushed !== null || ramPending.length > 0) {
      const markDiskFlushed = (): void => {
        if (unflushed !== null) store.markResetArchiveFlushed(chatId, unflushed.archiveRef);
      };
      if (unflushed !== null && unflushed.messages.length === 0 && ramPending.length === 0) {
        markDiskFlushed();
        return false;
      }
      this.queueFlush(
        chatId,
        archiveMessagesAfter(ramPending, unflushed?.messages ?? []),
        "stale-reset",
        turnId,
        markDiskFlushed,
      );
      return true;
    }
    return false;
  }

  async flushMemory(
    messages: ModelMessage[],
    trigger: MemoryFlushTrigger,
    scope: FlushScope = {},
  ): Promise<MemoryFlushOutcome> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_FLUSH_ATTEMPTS; attempt++) {
      try {
        return await runMemoryFlush({
          llm: this.deps.llm,
          messages,
          memory: this.deps.memory,
          memorySections: this.deps.memorySections,
          tz: this.deps.tz,
          budget: scope.budget,
          turnId: scope.turnId,
        });
      } catch (err) {
        lastError = err;
        console.warn(
          JSON.stringify({
            event: "memory_flush_failed",
            trigger,
            attempt,
            maxAttempts: MAX_FLUSH_ATTEMPTS,
            error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
          }),
        );
      }
    }
    throw lastError;
  }

  unflushedMessages(chatId: string, history: ModelMessage[]): ModelMessage[] {
    return history.slice(this.lastFlushMessageCount.get(chatId) ?? 0);
  }

  markFlushed(chatId: string, messageCount: number): void {
    this.pendingFlushMessages.delete(chatId);
    this.lastFlushMessageCount.set(chatId, messageCount);
  }

  deferUnflushed(chatId: string, history: ModelMessage[], messageCount: number): void {
    const unflushed = this.unflushedMessages(chatId, history);
    if (unflushed.length > 0) {
      this.pendingFlushMessages.set(chatId, [
        ...(this.pendingFlushMessages.get(chatId) ?? []),
        ...unflushed,
      ]);
    }
    this.lastFlushMessageCount.set(chatId, messageCount);
  }

  async flushNewMessages(
    chatId: string,
    history: ModelMessage[],
    trigger: MemoryFlushTrigger,
    scope: FlushScope = {},
    currentTurn: ModelMessage[] = [],
  ): Promise<void> {
    const window = [
      ...(this.pendingFlushMessages.get(chatId) ?? []),
      ...this.unflushedMessages(chatId, history),
      ...currentTurn,
    ];
    if (window.length === 0) {
      this.deps.log.info("memory_flush_skipped", { trigger, reason: "no_new_messages" });
      return;
    }
    await this.flushMemory(window, trigger, scope);
    this.markFlushed(chatId, history.length);
    if (currentTurn.length > 0 && scope.turnId !== undefined) {
      this.flushedTurnLines.set(chatId, {
        turnId: scope.turnId,
        messageCount: history.length + currentTurn.length,
      });
    }
  }

  queueFlush(
    chatId: string,
    messages: ModelMessage[],
    trigger: "stale-reset" | "soft-threshold",
    turnId: string,
    onFlushed?: () => void,
  ): void {
    void withSessionLock(chatId, async () => {
      const window = [...(this.pendingFlushMessages.get(chatId) ?? []), ...messages];
      if (window.length === 0) {
        this.deps.log.info("memory_flush_skipped", { trigger, reason: "no_new_messages" });
        onFlushed?.();
        return;
      }
      try {
        const outcome = await this.flushMemory(window, trigger, { turnId });
        const zeroWrite =
          outcome.writes === 0 &&
          outcome.ledgerAppends === 0 &&
          window.length >= FLUSH_ZERO_WRITE_MIN_MESSAGES;
        if (zeroWrite && trigger === "stale-reset") {
          console.warn(
            JSON.stringify({
              event: "memory_flush_zero_write_retry",
              messageCount: window.length,
            }),
          );
          await this.flushMemory(window, trigger, { turnId });
        }
        this.pendingFlushMessages.delete(chatId);
        onFlushed?.();
      } catch (err) {
        this.deps.log.warn(`Queued ${trigger} memory flush failed`, err);
      }
    });
  }
}
