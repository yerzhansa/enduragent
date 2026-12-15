import type { ModelMessage } from "ai";
import { setMessageProvenance, UNKNOWN_PROVENANCE } from "../provenance.js";
import type { CompactionControl } from "./compaction-scheduler.js";
import {
  computeHistoryTokenBudget,
  estimateTokens,
  MIN_PROMPT_BUDGET_TOKENS,
} from "./token-utils.js";
import { withToolResultsAdjacent } from "./tool-result-order.js";

export const EPISODE_TOKEN_BUDGET = 3_000;
export const KEEP_NEWEST_TURNS = 6;
export const COMPACTION_TRIGGER_RATIO = 0.8;
export const COMPACTION_TARGET_RATIO = 0.5;
export const EARLIER_CONVERSATION_HEADING = "[Earlier in this conversation]";

export type ContextEntryKind =
  | "turn"
  | "decision-requested"
  | "decision-settled"
  | "card"
  | "other";

export interface ContextEntryFacts {
  readonly athleteText?: string;
  readonly planReference?: string;
  readonly decision?: string;
}

export interface ContextEntry {
  readonly seq: number;
  readonly kind: ContextEntryKind;
  readonly localDay: string;
  readonly tokens: number;
  readonly messages: readonly ModelMessage[];
  readonly decision?: { readonly id: string; readonly settled: boolean };
  readonly facts: ContextEntryFacts;
}

export interface ContextEpisode {
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly firstDay: string;
  readonly lastDay: string;
  readonly text: string;
}

export interface ConversationContextSnapshot {
  readonly originSeq: number;
  readonly flushedThroughSeq: number;
  readonly episodes: readonly ContextEpisode[];
  readonly tail: readonly ContextEntry[];
}

export interface EpisodeDraft {
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly firstDay: string;
  readonly lastDay: string;
  readonly kind: "summary" | "digest";
  readonly text: string;
  readonly textTokens: number;
  readonly tokensBefore: number;
  readonly model: string | null;
  readonly promptVersion: number;
  readonly modelEntries: number;
}

export interface ConversationContextPort {
  readonly chatId: string;
  readonly compaction: CompactionControl;
  read(options?: {
    readonly retryingTurnId?: string;
  }): Promise<ConversationContextSnapshot | undefined>;
  readFlushWindow(afterSeq: number, throughSeq: number): Promise<ModelMessage[]>;
  advanceFlushWatermark(throughSeq: number): Promise<void>;
  commitEpisode(draft: EpisodeDraft): Promise<"committed" | "stale">;
}

export interface CompactionRange {
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly entries: readonly ContextEntry[];
  readonly tokens: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function tailBudgetWithin(historyBudget: number): number {
  return Math.max(historyBudget - EPISODE_TOKEN_BUDGET, MIN_PROMPT_BUDGET_TOKENS);
}

export function conversationTailBudget(params: {
  contextWindowTokens: number;
  systemPrompt: string;
  budgetRatio: number;
}): number {
  return tailBudgetWithin(computeHistoryTokenBudget(params));
}

export function tailTokens(tail: readonly ContextEntry[]): number {
  return tail.reduce((sum, entry) => sum + entry.tokens, 0);
}

export function needsCompaction(
  snapshot: ConversationContextSnapshot,
  tailBudget: number,
): boolean {
  return tailTokens(snapshot.tail) > tailBudget * COMPACTION_TRIGGER_RATIO;
}

export function cutAllowedAfter(tail: readonly ContextEntry[]): boolean[] {
  const spans = new Map<string, { from: number; to: number; settled: boolean }>();
  tail.forEach((entry, index) => {
    const decision = entry.decision;
    if (entry.kind === "turn") {
      for (const [id, span] of spans) spans.set(id, { ...span, settled: true });
    }
    if (decision === undefined) return;
    const span = spans.get(decision.id);
    if (span !== undefined) spans.set(decision.id, { ...span, to: index });
    else if (entry.kind === "decision-requested") {
      spans.set(decision.id, { from: index, to: index, settled: decision.settled });
    }
  });
  return tail.map((_, index) =>
    [...spans.values()].every((span) => span.from > index || (span.settled && span.to <= index)),
  );
}

export function fitTail(tail: readonly ContextEntry[], budget: number): readonly ContextEntry[] {
  const allowed = cutAllowedAfter(tail);
  const starts = [
    0,
    ...allowed.flatMap((ok, index) => (ok && index < tail.length - 1 ? [index + 1] : [])),
  ];
  for (const start of starts) {
    if (tailTokens(tail.slice(start)) <= budget) return tail.slice(start);
  }
  return tail.slice(starts[starts.length - 1] ?? 0);
}

export function chooseCompactionRange(
  snapshot: ConversationContextSnapshot,
  tailBudget: number,
): CompactionRange | undefined {
  const { tail } = snapshot;
  const turnIndexes = tail.flatMap((entry, index) =>
    entry.kind === "turn" || entry.kind === "decision-requested" ? [index] : [],
  );
  if (turnIndexes.length <= KEEP_NEWEST_TURNS) return undefined;
  const keepFrom = turnIndexes[turnIndexes.length - KEEP_NEWEST_TURNS] ?? 0;
  const allowed = cutAllowedAfter(tail);
  const total = tailTokens(tail);
  let removed = 0;
  let cut: number | undefined;
  for (let index = 0; index < keepFrom; index++) {
    const tokens = tail[index]?.tokens ?? 0;
    if (cut !== undefined && removed + tokens > tailBudget) break;
    removed += tokens;
    if (!allowed[index]) continue;
    cut = index;
    if (total - removed <= tailBudget * COMPACTION_TARGET_RATIO) break;
  }
  if (cut === undefined) return undefined;
  const entries = tail.slice(0, cut + 1);
  const newest = snapshot.episodes[snapshot.episodes.length - 1];
  const last = entries[entries.length - 1];
  if (last === undefined) return undefined;
  return {
    firstSeq: newest === undefined ? snapshot.originSeq : newest.lastSeq + 1,
    lastSeq: last.seq,
    entries,
    tokens: tailTokens(entries),
  };
}

function dayParts(day: string): { year: string; label: string } {
  const [year = "", month = "", date = ""] = day.split("-");
  return { year, label: `${Number(date)} ${MONTHS[Number(month) - 1] ?? month}` };
}

export function formatDayRange(firstDay: string, lastDay: string): string {
  const first = dayParts(firstDay);
  const last = dayParts(lastDay);
  if (firstDay === lastDay) return `${last.label} ${last.year}`;
  if (first.year === last.year) return `${first.label} – ${last.label} ${last.year}`;
  return `${first.label} ${first.year} – ${last.label} ${last.year}`;
}

function episodeSection(episode: ContextEpisode): string {
  return `[${formatDayRange(episode.firstDay, episode.lastDay)}]\n${episode.text}`;
}

export function earlierConversationMessage(
  episodes: readonly ContextEpisode[],
  budget: number = EPISODE_TOKEN_BUDGET,
): ModelMessage | undefined {
  const shown: string[] = [];
  let used = 0;
  for (const episode of [...episodes].reverse()) {
    const section = episodeSection(episode);
    const tokens = estimateTokens(section);
    if (used + tokens > budget) break;
    used += tokens;
    shown.unshift(section);
  }
  if (shown.length === 0) return undefined;
  return setMessageProvenance(
    { role: "system", content: [EARLIER_CONVERSATION_HEADING, ...shown].join("\n\n") },
    UNKNOWN_PROVENANCE,
  );
}

export function conversationMessages(
  snapshot: ConversationContextSnapshot,
  tailBudget = Number.POSITIVE_INFINITY,
): ModelMessage[] {
  const earlier = earlierConversationMessage(snapshot.episodes);
  return withToolResultsAdjacent([
    ...(earlier === undefined ? [] : [earlier]),
    ...fitTail(snapshot.tail, tailBudget).flatMap((entry) => entry.messages),
  ]);
}

export async function readConversationRequest(
  port: ConversationContextPort,
  historyBudget: number,
  turnId?: string,
  resumesTurn = false,
): Promise<{
  kept: ModelMessage[];
  dropped: ModelMessage[];
  previousSummary: undefined;
  previousSummaryProvenance: undefined;
}> {
  const snapshot = await port.read(
    resumesTurn && turnId !== undefined ? { retryingTurnId: turnId } : undefined,
  );
  return {
    kept:
      snapshot === undefined ? [] : conversationMessages(snapshot, tailBudgetWithin(historyBudget)),
    dropped: [],
    previousSummary: undefined,
    previousSummaryProvenance: undefined,
  };
}
