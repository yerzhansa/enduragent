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
  type ConversationContextSnapshot,
  type EpisodeDraft,
} from "./conversation-context.js";
import {
  buildDigest,
  EPISODE_PROMPT_VERSION,
  EPISODE_SUMMARY_MAX_CALLS,
  MaintenanceBudgetExhaustedError,
} from "./episode-summary.js";
import { FLUSH_MAX_STEPS } from "./memory-flush.js";

export interface FlushOptions {
  readonly signal: AbortSignal;
  readonly maxSteps: number;
  readonly beforeWrite: () => Promise<void>;
  readonly onStepFinish: () => void;
}

export interface CompactionJobInput {
  readonly port: ConversationContextPort;
  readonly run: CompactionRunContext;
  readonly tailBudget: () => Promise<number>;
  readonly flush: (
    messages: ModelMessage[],
    options: FlushOptions,
  ) => Promise<{ readonly steps: number }>;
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

async function chargedFlush(
  input: CompactionJobInput,
  messages: ModelMessage[],
  maxSteps: number,
  beforeWrite: () => Promise<void>,
): Promise<void> {
  let finished = 0;
  let steps: number | undefined;
  try {
    ({ steps } = await input.flush(messages, {
      signal: input.run.signal,
      maxSteps,
      beforeWrite,
      onStepFinish: () => {
        finished += 1;
      },
    }));
  } finally {
    input.run.chargeModelCalls(steps ?? finished + 1);
  }
}

async function flushThrough(
  input: CompactionJobInput,
  flushedThroughSeq: number,
  cut: number,
  callsToKeep: number,
): Promise<"flushed" | "broken-off" | "no-messages" | "stopped"> {
  const { port, run } = input;
  let wrote = false;
  let advancing: Promise<void> | undefined;
  try {
    const messages = await port.readFlushWindow(flushedThroughSeq, cut);
    if (messages.length > 0) {
      const maxSteps = FLUSH_MAX_STEPS;
      if (run.modelCallsLeft() < maxSteps + callsToKeep) return "stopped";
      await chargedFlush(input, messages, maxSteps, () => {
        wrote = true;
        advancing ??= port.advanceFlushWatermark(cut).catch((error: unknown) => {
          wrote = false;
          advancing = undefined;
          throw error;
        });
        return advancing;
      });
    }
    await port.advanceFlushWatermark(cut);
    return messages.length > 0 ? "flushed" : "no-messages";
  } catch (error) {
    if (wrote) await port.advanceFlushWatermark(cut);
    if (!run.signal.aborted) input.log.warn("conversation_flush_failed", error);
    return wrote ? "broken-off" : "stopped";
  }
}

async function flushEachPart(
  input: CompactionJobInput,
  { episodes, flushedThroughSeq }: ConversationContextSnapshot,
  range: CompactionRange,
): Promise<void> {
  const { run } = input;
  let from = flushedThroughSeq;
  let callsToKeep = run.hasSavedOlderPart(range.firstSeq) ? EPISODE_SUMMARY_MAX_CALLS : 0;
  for (const cut of [...episodes.map(({ lastSeq }) => lastSeq), range.lastSeq]) {
    if (cut <= from) continue;
    const result = await flushThrough(input, from, cut, callsToKeep);
    const saved = result === "flushed" || result === "broken-off";
    if (saved && cut < range.firstSeq) run.rememberOlderPart(range.firstSeq);
    if (result === "stopped" || result === "broken-off" || run.signal.aborted) return;
    if (saved) callsToKeep = EPISODE_SUMMARY_MAX_CALLS;
    from = cut;
  }
}

async function summarizeRange(
  input: CompactionJobInput,
  range: CompactionRange,
): Promise<Summary | "failed" | "aborted"> {
  const { run } = input;
  const digest: Summary = { kind: "digest", text: buildDigest(range.entries), model: null };
  const failures = run.failuresFor(range.firstSeq);
  if (failures >= COMPACTION_MAX_FAILURES) return digest;
  const chargeModelCall = (): boolean => {
    if (run.modelCallsLeft() < 1) return false;
    run.chargeModelCalls(1);
    return true;
  };
  try {
    const summary = await input.summarize(range.entries, run.signal, chargeModelCall);
    return { kind: "summary", text: summary.text, model: summary.model };
  } catch (error) {
    if (error instanceof MaintenanceBudgetExhaustedError) return digest;
    if (run.signal.aborted) return "aborted";
    input.log.warn("conversation_summary_failed", error, { firstSeq: range.firstSeq });
    return failures + 1 >= COMPACTION_MAX_FAILURES ? digest : "failed";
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
  await flushEachPart(input, snapshot, range);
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
