import type { ModelMessage } from "ai";
import type { CoachDecisionReadModel, PlanReferenceSelection } from "@enduragent/coach-contract";
import type { TranscriptDecisionRecord, TranscriptTurnRecord } from "@enduragent/core";
import {
  withToolResultsAdjacent,
  type CompactionControl,
  type ContextEntry,
  type ContextEntryFacts,
  type ContextEntryKind,
  type ConversationContextPort,
} from "@enduragent/engine";
import type {
  CoachTimelineEntry,
  CoachTimelineEntryKind,
  CoachTimelineRepository,
} from "@enduragent/kernel/store";
import { messagesOf, type SessionLine } from "./model-lines.js";
import { retriedTurnSeqs, TIMELINE_CHAT_ID } from "./records.js";

const EPISODES_READ = 16;
const CUT_MARK = "[This reply was cut off before it was finished.]";

export interface ContextPortInput {
  readonly repository: CoachTimelineRepository;
  readonly compaction: CompactionControl;
  readonly getDecision: (decisionId: string) => Promise<CoachDecisionReadModel | null>;
  readonly now: () => number;
}

const KINDS: Readonly<Record<CoachTimelineEntryKind, ContextEntryKind>> = {
  turn: "turn",
  "turn-interrupted": "turn",
  "decision-requested": "decision-requested",
  "decision-answered": "decision-settled",
  "decision-skipped": "decision-settled",
  "decision-abandoned": "decision-settled",
  "decision-continuation-completed": "decision-settled",
  card: "card",
  "card-resolved": "card",
  "legacy-boundary": "other",
};

function planReferenceText(reference: PlanReferenceSelection): string {
  if (reference.kind === "current_week") return `looked at Training Week ${reference.weekNumber}`;
  if (reference.kind === "workout_detail") return "looked at a Plan workout";
  return "looked at the Plan summary";
}

function decisionOutcome(decision: CoachDecisionReadModel | null): string {
  if (decision === null || decision.status === "unanswered") return "still open";
  if (decision.status === "skipped") return "skipped";
  if (decision.status === "abandoned") return "not answered";
  const answer = decision.answer;
  if (answer.kind === "message") return "answered in the next message";
  const chosen =
    answer.kind === "custom"
      ? `answered in their own words: "${answer.text.slice(0, 160)}"`
      : `answered "${decision.options.find((option) => option.id === answer.optionId)?.label ?? answer.optionId}"`;
  return decision.continuation.status === "pending" ? `${chosen}, reply pending` : chosen;
}

function isSettled(decision: CoachDecisionReadModel | null): boolean {
  if (decision === null || decision.status === "unanswered") return false;
  return decision.status !== "answered" || decision.continuation.status === "completed";
}

function modelLines(entry: CoachTimelineEntry): SessionLine[] {
  return entry.modelJson === null ? [] : (JSON.parse(entry.modelJson) as SessionLine[]);
}

function asRead(entry: CoachTimelineEntry, lines: readonly SessionLine[]): ModelMessage[] {
  if (entry.kind !== "turn-interrupted") return messagesOf(lines);
  return messagesOf(
    lines.map((line) =>
      line.role === "assistant" && typeof line.content === "string" && line.content !== ""
        ? { ...line, content: `${line.content}\n\n${CUT_MARK}` }
        : line,
    ),
  );
}

function isRetriedAttempt(entry: CoachTimelineEntry, turnId: string | undefined): boolean {
  if (turnId === undefined || entry.kind !== "turn-interrupted") return false;
  return (JSON.parse(entry.displayJson) as TranscriptTurnRecord).turnId === turnId;
}

export function createConversationContextPort(input: ContextPortInput): ConversationContextPort {
  const { repository } = input;

  const project = async (entry: CoachTimelineEntry, replaced: boolean): Promise<ContextEntry> => {
    const kind = KINDS[entry.kind];
    const base = {
      seq: entry.seq,
      kind,
      localDay: entry.localDay,
      tokens: replaced ? 0 : entry.modelTokens,
      messages: replaced ? [] : asRead(entry, modelLines(entry)),
    };
    if (replaced) return { ...base, facts: {} };
    if (kind === "turn") {
      const record = JSON.parse(entry.displayJson) as TranscriptTurnRecord;
      const facts: ContextEntryFacts = {
        athleteText: record.athleteText,
        ...(record.planReference === undefined
          ? {}
          : { planReference: planReferenceText(record.planReference) }),
      };
      return { ...base, facts };
    }
    if (kind !== "decision-requested" && kind !== "decision-settled") return { ...base, facts: {} };
    const record = JSON.parse(entry.displayJson) as TranscriptDecisionRecord;
    if (record.kind !== "decision-requested") {
      return { ...base, decision: { id: record.decisionId, settled: true }, facts: {} };
    }
    const decision = await input.getDecision(record.decisionId);
    return {
      ...base,
      decision: { id: record.decisionId, settled: isSettled(decision) },
      facts: {
        athleteText: record.athleteText,
        decision: `${record.question} (${decisionOutcome(decision)})`,
      },
    };
  };

  const flushMessages = (entry: CoachTimelineEntry): ModelMessage[] => {
    if (entry.modelJson !== null) return asRead(entry, modelLines(entry));
    if (entry.kind !== "turn" && entry.kind !== "turn-interrupted") return [];
    const record = JSON.parse(entry.displayJson) as TranscriptTurnRecord;
    return asRead(entry, [
      { role: "user", content: record.athleteText, ts: record.completedAt },
      { role: "assistant", content: record.coachText, ts: record.completedAt },
    ]).filter((message) => message.content !== "");
  };

  return {
    chatId: TIMELINE_CHAT_ID,
    compaction: input.compaction,

    async read(options) {
      const state = await repository.readContextState();
      if (state === undefined) return undefined;
      const episodes = (await repository.readNewestEpisodes(EPISODES_READ)).reverse();
      const newest = episodes[episodes.length - 1];
      const afterSeq = Math.max(state.originSeq - 1, newest?.lastSeq ?? 0);
      const entries = await repository.readModelEntries(afterSeq);
      const superseded = await retriedTurnSeqs(repository, entries);
      const retried = options?.retryingTurnId;
      const tail: ContextEntry[] = [];
      for (const entry of entries)
        tail.push(
          await project(entry, superseded.has(entry.seq) || isRetriedAttempt(entry, retried)),
        );
      return {
        originSeq: state.originSeq,
        flushedThroughSeq: state.flushedThroughSeq,
        episodes: episodes.map((episode) => ({
          firstSeq: episode.firstSeq,
          lastSeq: episode.lastSeq,
          firstDay: episode.firstDay,
          lastDay: episode.lastDay,
          text: episode.text,
        })),
        tail,
      };
    },

    async readFlushWindow(afterSeq, throughSeq) {
      const flushedByLegacyChat = await repository.readLegacyFlushedThroughSeq();
      const entries = await repository.readEntriesInRange(afterSeq + 1, throughSeq);
      const superseded = await retriedTurnSeqs(repository, entries);
      return withToolResultsAdjacent(
        entries
          .filter((entry) => entry.source !== "migrated" || entry.seq > flushedByLegacyChat)
          .filter((entry) => !superseded.has(entry.seq))
          .flatMap(flushMessages),
      );
    },

    advanceFlushWatermark: (throughSeq) =>
      repository.advanceFlushWatermark(throughSeq, input.now()),

    commitEpisode: (draft) =>
      repository.commitEpisode(
        {
          firstSeq: draft.firstSeq,
          lastSeq: draft.lastSeq,
          firstDay: draft.firstDay,
          lastDay: draft.lastDay,
          kind: draft.kind,
          text: draft.text,
          textTokens: draft.textTokens,
          tokensBefore: draft.tokensBefore,
          model: draft.model,
          promptVersion: draft.promptVersion,
          createdAtMs: input.now(),
        },
        draft.modelEntries,
      ),
  };
}
