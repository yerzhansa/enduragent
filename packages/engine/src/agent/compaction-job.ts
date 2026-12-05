import type { ModelMessage } from "ai";
import type { LoggerPort } from "../host-ports.js";
import type { CompactionOutcome, CompactionRunContext } from "./compaction-scheduler.js";
import { COMPACTION_MAX_FAILURES } from "./compaction-scheduler.js";
import { estimateTokens } from "./token-utils.js";
import {
  chooseCompactionRange,
  needsCompaction,
  type CompactionRange,
  type ContextEntry,
  type ConversationContextPort,
  type EpisodeDraft,
} from "./conversation-context.js";
import {
  buildDigest,
  EPISODE_PROMPT_VERSION,
  MaintenanceBudgetExhaustedError,
} from "./episode-summary.js";

export interface CompactionJobInput {
  readonly port: ConversationContextPort;
  readonly run: CompactionRunContext;
  readonly tailBudget: () => Promise<number>;
  readonly flush: (messages: ModelMessage[], signal: AbortSignal) => Promise<void>;
  readonly summarize: (
    entries: readonly ContextEntry[],
    signal: AbortSignal,
    chargeModelCall: () => boolean,
  ) => Promise<{ readonly text: string; readonly model: string }>;
  readonly log: LoggerPort;
}

type Summary = {
  readonly kind: "summary" | "digest";
  readonly text: string;
  readonly model: string | null;
};

async function flushThrough(input: CompactionJobInput, flushedThroughSeq: number, cut: number) {
  const { port, run } = input;
  if (flushedThroughSeq >= cut) return;
  try {
    const messages = await port.readFlushWindow(flushedThroughSeq, cut);
    if (messages.length > 0) {
      if (!run.chargeModelCall()) return;
      await input.flush(messages, run.signal);
    }
    await port.advanceFlushWatermark(cut);
  } catch (error) {
    if (run.signal.aborted) return;
    input.log.warn("conversation_flush_failed", error);
  }
}

async function summarizeRange(
  input: CompactionJobInput,
  range: CompactionRange,
): Promise<Summary | "failed" | "aborted"> {
  const digest: Summary = { kind: "digest", text: buildDigest(range.entries), model: null };
  if (input.run.failuresFor(range.firstSeq) >= COMPACTION_MAX_FAILURES) return digest;
  try {
    const summary = await input.summarize(range.entries, input.run.signal, () =>
      input.run.chargeModelCall(),
    );
    return { kind: "summary", text: summary.text, model: summary.model };
  } catch (error) {
    if (error instanceof MaintenanceBudgetExhaustedError) return digest;
    if (input.run.signal.aborted) return "aborted";
    input.log.warn("conversation_summary_failed", error, { firstSeq: range.firstSeq });
    return "failed";
  }
}

function draftOf(range: CompactionRange, summary: Summary): EpisodeDraft {
  const first = range.entries[0];
  const last = range.entries[range.entries.length - 1];
  return {
    firstSeq: range.firstSeq,
    lastSeq: range.lastSeq,
    firstDay: first?.localDay ?? "",
    lastDay: last?.localDay ?? "",
    kind: summary.kind,
    text: summary.text,
    textTokens: estimateTokens(summary.text),
    tokensBefore: range.tokens,
    model: summary.model,
    promptVersion: EPISODE_PROMPT_VERSION,
    modelEntries: range.entries.length,
  };
}

export async function runCompactionJob(input: CompactionJobInput): Promise<CompactionOutcome> {
  const { port, run } = input;
  const snapshot = await port.read();
  if (snapshot === undefined) return { status: "idle" };
  const tailBudget = await input.tailBudget();
  if (!needsCompaction(snapshot, tailBudget)) return { status: "idle" };
  const range = chooseCompactionRange(snapshot, tailBudget);
  if (range === undefined) return { status: "idle" };
  await flushThrough(input, snapshot.flushedThroughSeq, range.lastSeq);
  if (run.signal.aborted) return { status: "aborted" };
  const summary = await summarizeRange(input, range);
  if (summary === "aborted") return { status: "aborted" };
  if (summary === "failed") return { status: "failed", firstSeq: range.firstSeq };
  const committed = await port.commitEpisode(draftOf(range, summary));
  input.log.info("conversation_compaction", {
    outcome: committed,
    kind: summary.kind,
    entries: range.entries.length,
    tokensBefore: range.tokens,
  });
  return committed === "committed"
    ? { status: "committed", firstSeq: range.firstSeq, kind: summary.kind }
    : { status: "stale" };
}
