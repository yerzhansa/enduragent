import type { ModelMessage } from "ai";
import {
  CoachDecisionAnswerSchema,
  CoachDecisionContinuationLineageSchema,
  CoachDecisionReadModelSchema,
  type CoachDecisionReadModel,
  type PlanIntakePatch,
} from "@enduragent/coach-contract";
import type {
  TranscriptDecisionAnsweredInput,
  TranscriptDecisionContinuationCompletedInput,
  TranscriptDecisionRecord,
  TranscriptDecisionRequestedInput,
  TranscriptDecisionSkippedInput,
  TranscriptTurnRecord,
} from "@enduragent/core";
import {
  conversationMessages,
  type ChatLineage,
  type CompactionControl,
  type ConversationContextPort,
  type TranscriptCompletedTurnInput,
} from "@enduragent/engine";
import type { CoachTimelineEntry, CoachTimelineRepository } from "@enduragent/kernel/store";
import type { ChatPart } from "../desktop-chat/ports.js";
import { createConversationContextPort } from "./context-port.js";
import {
  localDayFormatter,
  modelColumns,
  turnModelLines,
  decisionModelLines,
  type SessionLine,
} from "./model-lines.js";
import {
  assertTimelineRecord,
  decisionEntryId,
  entryIdOf,
  entryKindOf,
  foldDecision,
  MAX_RECORD_BYTES,
  occurredAtOf,
  shortened,
  TIMELINE_CHAT_ID,
  turnAttempts,
  turnEntryId,
  type TimelineContentRecord,
  type TimelineDecisionRecord,
} from "./records.js";
import {
  assertCardRecord,
  cardEntryIdOf,
  cardOccurredAtOf,
  isCardRecord,
  type TimelineCardContentRecord,
} from "./card-records.js";

const DECISION_PARTS = ["requested", "answered", "skipped", "abandoned", "continuation"] as const;

export interface SqliteConversationStoreOptions {
  readonly repository: CoachTimelineRepository;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly compaction: CompactionControl;
  readonly changed?: ((part: ChatPart) => void) | undefined;
}

class TimelineRecordTooLargeError extends Error {
  readonly code = "TRANSCRIPT_RECORD_TOO_LARGE";
}

function isActive(decision: CoachDecisionReadModel | null): boolean {
  return (
    decision?.status === "unanswered" ||
    (decision?.status === "answered" && decision.continuation.status === "pending")
  );
}

function answeredWithNoReply(decision: CoachDecisionReadModel): boolean {
  return (
    decision.status === "answered" &&
    decision.continuation.status === "completed" &&
    decision.continuation.coachText === ""
  );
}

function recordOf<T extends TimelineContentRecord>(entry: CoachTimelineEntry): T {
  return JSON.parse(entry.displayJson) as T;
}

export class SqliteConversationStore {
  private terminalTurnIds = new Set<string>();
  private visibleEntries = 0;
  private pendingModel: { readonly turnId: string; readonly lines: SessionLine[] } | null = null;
  private unsaved: {
    readonly record: TranscriptTurnRecord;
    readonly lines: readonly SessionLine[] | null;
  } | null = null;
  readonly context: ConversationContextPort;

  private constructor(private readonly options: SqliteConversationStoreOptions) {
    this.context = createConversationContextPort({
      repository: options.repository,
      compaction: options.compaction,
      getDecision: (decisionId) => this.getDecision(decisionId),
      now: options.now,
    });
  }

  static async open(options: SqliteConversationStoreOptions): Promise<SqliteConversationStore> {
    const store = new SqliteConversationStore(options);
    await store.refresh();
    return store;
  }

  async refresh(): Promise<void> {
    this.terminalTurnIds = new Set(await this.options.repository.readTerminalTurnIds());
    this.visibleEntries = await this.options.repository.countVisibleEntries();
    this.options.changed?.({ kind: "everything" });
  }

  terminalTurnIdSet(): ReadonlySet<string> {
    return this.terminalTurnIds;
  }

  hasSession(): boolean {
    return this.visibleEntries > 0;
  }

  async load(): Promise<{ messages: ModelMessage[]; lastMessageTime: string | null }> {
    const snapshot = await this.context.read();
    return {
      messages: snapshot === undefined ? [] : conversationMessages(snapshot),
      lastMessageTime: null,
    };
  }

  appendTurn(
    userContent: string,
    assistantContent: string,
    lineage: ChatLineage,
    turnId: string | undefined,
  ): void {
    this.pendingModel = null;
    if (turnId === undefined || assistantContent.trim() === "") return;
    const ts = new Date(this.options.now()).toISOString();
    this.pendingModel = {
      turnId,
      lines: turnModelLines(userContent, assistantContent, lineage, ts),
    };
  }

  overwriteHistory(): void {
    throw new Error("The desktop conversation history is append-only.");
  }

  async appendTurnRecord(
    kind: "turn-completed" | "turn-interrupted",
    input: TranscriptCompletedTurnInput,
  ): Promise<void> {
    const record: TranscriptTurnRecord = {
      version: 1,
      kind,
      chatId: input.chatId,
      turnId: input.turnId,
      completedAt: input.completedAt,
      athleteText: input.athleteText,
      coachText: input.coachText,
      ...(input.attachments === undefined ? {} : { attachments: [...input.attachments] }),
      ...(input.planReference === undefined ? {} : { planReference: { ...input.planReference } }),
      ...(input.planHandoff === undefined ? {} : { planHandoff: { ...input.planHandoff } }),
    };
    const pending = this.pendingModel;
    this.pendingModel = null;
    if (
      kind === "turn-interrupted" &&
      !/\S/u.test(input.coachText) &&
      (await this.options.repository.readEntry(input.turnId)) !== undefined
    ) {
      return;
    }
    const lines = pending?.turnId === input.turnId ? pending.lines : null;
    try {
      await this.insert(record, lines);
    } catch (error) {
      if (kind === "turn-completed") this.unsaved = { record: shortened(record), lines };
      throw error;
    }
    if (kind === "turn-completed") this.terminalTurnIds.add(input.turnId);
  }

  unsavedReply(turnId: string): string | null {
    return this.unsaved?.record.turnId === turnId ? this.unsaved.record.coachText : null;
  }

  dropUnsavedReply(): void {
    this.unsaved = null;
  }

  async saveAgain(turnId: string): Promise<boolean> {
    const { unsaved } = this;
    if (unsaved?.record.turnId !== turnId) return false;
    await this.insert(unsaved.record, unsaved.lines);
    this.terminalTurnIds.add(turnId);
    this.dropUnsavedReply();
    return true;
  }

  async appendDecisionRequested(
    input: TranscriptDecisionRequestedInput,
  ): Promise<CoachDecisionReadModel> {
    const parsed = CoachDecisionReadModelSchema.parse(input.decision);
    if (parsed.status !== "unanswered" || input.turnId === "" || input.toolCallId === "") {
      throw new TypeError("Decision request is invalid.");
    }
    const newest = await this.newestRequest();
    if (newest?.toolCallId === input.toolCallId) {
      const existing = await this.getDecision(newest.decisionId);
      if (newest.decisionId === parsed.decisionId && existing !== null) return existing;
      throw new Error("Tool call identifier already belongs to another decision request.");
    }
    if ((await this.getDecision(parsed.decisionId)) !== null) {
      throw new Error("Decision identifier already exists.");
    }
    if (isActive(await this.getDecision())) throw new Error("A decision is already active.");
    const record: TranscriptDecisionRecord = {
      version: 1,
      kind: "decision-requested",
      chatId: parsed.chatId,
      turnId: input.turnId,
      decisionId: parsed.decisionId,
      toolCallId: input.toolCallId,
      messageId: parsed.messageId,
      athleteText: input.athleteText,
      question: parsed.question,
      options: parsed.options,
      requestedAt: input.requestedAt,
      ...(input.planIntakePatch === undefined ? {} : { planIntakePatch: input.planIntakePatch }),
    };
    await this.insert(record, decisionModelLines(record, null));
    this.terminalTurnIds.add(input.turnId);
    return parsed;
  }

  async answerDecision(
    input: TranscriptDecisionAnsweredInput & { readonly turnId?: string },
  ): Promise<CoachDecisionReadModel> {
    if (!CoachDecisionAnswerSchema.safeParse(input.answer).success || input.consequence === "") {
      throw new TypeError("Decision answer is invalid.");
    }
    const current = await this.requireDecision(input.decisionId);
    if (current.status === "answered") {
      if (
        JSON.stringify(current.answer) === JSON.stringify(input.answer) &&
        current.consequence === input.consequence &&
        current.continuation.continuationId === input.continuationId
      ) {
        return current;
      }
      throw new Error("Decision is immutable after it is answered.");
    }
    if (current.status !== "unanswered") throw new Error("Decision is already terminal.");
    const answer = input.answer;
    if (answer.kind === "option" && !current.options.some((o) => o.id === answer.optionId)) {
      throw new TypeError("Decision answer references an unknown option.");
    }
    const record: TimelineDecisionRecord = {
      version: 1,
      kind: "decision-answered",
      chatId: input.chatId,
      decisionId: input.decisionId,
      answer: input.answer,
      consequence: input.consequence,
      continuationId: input.continuationId,
      ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
      answeredAt: input.answeredAt,
    };
    await this.insert(record, decisionModelLines(record, null));
    return this.requireDecision(input.decisionId);
  }

  async skipDecision(input: TranscriptDecisionSkippedInput): Promise<CoachDecisionReadModel> {
    const current = await this.requireDecision(input.decisionId);
    if (current.status === "skipped") return current;
    if (current.status !== "unanswered" && !answeredWithNoReply(current))
      throw new Error("Decision is already terminal.");
    const record: TranscriptDecisionRecord = {
      version: 1,
      kind: "decision-skipped",
      chatId: input.chatId,
      decisionId: input.decisionId,
      skippedAt: input.skippedAt,
    };
    await this.insert(record, decisionModelLines(record, current));
    return this.requireDecision(input.decisionId);
  }

  async completeDecisionContinuation(
    input: Omit<TranscriptDecisionContinuationCompletedInput, "lineage"> &
      Partial<Pick<TranscriptDecisionContinuationCompletedInput, "lineage">>,
  ): Promise<CoachDecisionReadModel> {
    if (
      input.turnId === "" ||
      (input.coachText === "") !== (input.lineage === undefined) ||
      !CoachDecisionContinuationLineageSchema.optional().safeParse(input.lineage).success
    ) {
      throw new TypeError("Decision continuation completion is invalid.");
    }
    const current = await this.requireDecision(input.decisionId);
    if (current.status !== "answered") throw new Error("Decision has no continuation.");
    if (current.continuation.continuationId !== input.continuationId) {
      throw new Error("Decision continuation identifier does not match.");
    }
    if (current.continuation.status === "completed") {
      if (
        current.continuation.turnId === input.turnId &&
        current.continuation.coachText === input.coachText &&
        JSON.stringify(current.continuation.lineage) === JSON.stringify(input.lineage)
      ) {
        return current;
      }
      throw new Error("Decision continuation is immutable after it is completed.");
    }
    const record: TranscriptDecisionRecord = {
      version: 1,
      kind: "decision-continuation-completed",
      chatId: input.chatId,
      decisionId: input.decisionId,
      continuationId: input.continuationId,
      turnId: input.turnId,
      coachText: input.coachText,
      ...(input.lineage === undefined ? {} : { lineage: input.lineage }),
      completedAt: input.completedAt,
    };
    await this.insert(record, decisionModelLines(record, current));
    return this.requireDecision(input.decisionId);
  }

  async getDecision(decisionId?: string): Promise<CoachDecisionReadModel | null> {
    const id = decisionId ?? (await this.newestRequest())?.decisionId;
    if (id === undefined) return null;
    const entries = await this.options.repository.readEntriesById(
      DECISION_PARTS.map((part) => decisionEntryId(id, part)),
    );
    return foldDecision(entries.map((entry) => recordOf<TranscriptDecisionRecord>(entry)));
  }

  async getDecisionAthleteText(decisionId: string): Promise<string | null> {
    return (await this.requestRecord(decisionId))?.athleteText ?? null;
  }

  async getDecisionPlanIntakePatch(decisionId: string): Promise<PlanIntakePatch | null> {
    return (await this.requestRecord(decisionId))?.planIntakePatch ?? null;
  }

  async readCurrentConversation(): Promise<TranscriptTurnRecord[]> {
    const state = await this.options.repository.readContextState();
    if (state === undefined) return [];
    const entries = await this.options.repository.readEntriesFrom(state.originSeq, [
      "turn",
      "turn-interrupted",
    ]);
    return entries.map((entry) => recordOf<TranscriptTurnRecord>(entry));
  }

  async appendCardRecord(
    record: TimelineCardContentRecord,
    line: SessionLine,
  ): Promise<CoachTimelineEntry> {
    await this.insert(record, [line], { ifAbsent: true });
    const entry = await this.options.repository.readEntry(cardEntryIdOf(record));
    if (entry === undefined) throw new Error("Coach timeline card was not stored.");
    return entry;
  }

  async readCardEntry(entryId: string): Promise<CoachTimelineEntry | undefined> {
    const entry = await this.options.repository.readEntry(entryId);
    return entry?.kind === "card" || entry?.kind === "card-resolved" ? entry : undefined;
  }

  readNewestCardEntry(idPrefix: string): Promise<CoachTimelineEntry | undefined> {
    return this.options.repository.readNewestWithIdPrefix("card", idPrefix);
  }

  async lastEntriesOfTurns(
    turnIds: readonly string[],
  ): Promise<ReadonlyMap<string, CoachTimelineEntry>> {
    const last = new Map<string, CoachTimelineEntry>();
    if (turnIds.length === 0) return last;
    const keep = (turnId: string, entry: CoachTimelineEntry) => {
      if (entry.seq > (last.get(turnId)?.seq ?? 0)) last.set(turnId, entry);
    };
    for (const turnId of turnIds) {
      for (const entry of await turnAttempts(this.options.repository, turnId)) keep(turnId, entry);
    }
    const decisions = await this.options.repository.readEntriesFrom(1, [
      "decision-requested",
      "decision-continuation-completed",
    ]);
    for (const entry of decisions) {
      const { turnId } = recordOf<{ readonly turnId: string } & TranscriptDecisionRecord>(entry);
      if (turnIds.includes(turnId)) keep(turnId, entry);
    }
    return last;
  }

  async lastEntryAt(atMs: number): Promise<CoachTimelineEntry | undefined> {
    const position = { occurredAtMs: atMs + 1, seq: 0 };
    return (await this.options.repository.readVisibleBefore(position, 1))[0];
  }

  private async newestRequest() {
    const repository = this.options.repository;
    const state = await repository.readContextState();
    const entry = await repository.readNewestModelEntryOfKind(
      "decision-requested",
      state?.originSeq ?? 1,
    );
    return entry === undefined
      ? undefined
      : recordOf<Extract<TranscriptDecisionRecord, { kind: "decision-requested" }>>(entry);
  }

  private async requestRecord(decisionId: string) {
    const entry = await this.options.repository.readEntry(decisionEntryId(decisionId, "requested"));
    return entry === undefined
      ? undefined
      : recordOf<Extract<TranscriptDecisionRecord, { kind: "decision-requested" }>>(entry);
  }

  private async requireDecision(decisionId: string): Promise<CoachDecisionReadModel> {
    const decision = await this.getDecision(decisionId);
    if (decision === null) throw new Error("Decision was not found.");
    return decision;
  }

  private async nextTurnEntryId(turnId: string): Promise<string> {
    let attempt = 1;
    while ((await this.options.repository.readEntry(turnEntryId(turnId, attempt))) !== undefined) {
      attempt += 1;
    }
    return turnEntryId(turnId, attempt);
  }

  private async insert(
    record: TimelineContentRecord | TimelineCardContentRecord,
    lines: readonly SessionLine[] | null,
    options: { readonly ifAbsent: boolean } = { ifAbsent: false },
  ): Promise<void> {
    if (record.chatId !== TIMELINE_CHAT_ID) throw new TypeError("Coach timeline chat is invalid.");
    if (isCardRecord(record)) assertCardRecord(record);
    else assertTimelineRecord(record);
    const displayJson = JSON.stringify(record);
    if (Buffer.byteLength(displayJson, "utf8") + 1 > MAX_RECORD_BYTES) {
      throw new TimelineRecordTooLargeError("Coach timeline record is too large.");
    }
    const occurredAtMs = Date.parse(
      isCardRecord(record) ? cardOccurredAtOf(record) : occurredAtOf(record),
    );
    const repository = this.options.repository;
    const inserted = await repository.transaction(async () => {
      const id = isCardRecord(record)
        ? cardEntryIdOf(record)
        : record.kind === "turn-completed" || record.kind === "turn-interrupted"
          ? await this.nextTurnEntryId(record.turnId)
          : entryIdOf(record);
      if (options.ifAbsent && (await repository.readEntry(id)) !== undefined) return undefined;
      const [seq] = await repository.insertEntries([
        {
          id,
          kind: isCardRecord(record) ? record.kind : entryKindOf(record),
          occurredAtMs,
          localDay: localDayFormatter(this.options.timezone())(occurredAtMs),
          displayJson,
          ...modelColumns(lines),
          source: "live",
        },
      ]);
      if (seq !== undefined && (await repository.readContextState()) === undefined) {
        await repository.writeContextState({
          originSeq: seq,
          flushedThroughSeq: seq - 1,
          updatedAtMs: this.options.now(),
        });
      }
      return seq;
    });
    if (inserted === undefined) return;
    this.visibleEntries += 1;
    this.options.changed?.({ kind: "items", seq: inserted });
  }
}
