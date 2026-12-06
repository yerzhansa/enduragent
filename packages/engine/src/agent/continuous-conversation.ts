import type { ModelMessage } from "ai";
import type { LoggerPort, MemoryStorePort } from "../host-ports.js";
import type { LLM } from "../llm.js";
import type { MemorySectionSpec } from "../sport.js";
import { runCompactionJob } from "./compaction-job.js";
import type { CompactionRunner } from "./compaction-scheduler.js";
import { conversationTailBudget, type ConversationContextPort } from "./conversation-context.js";
import { summarizeEpisode } from "./episode-summary.js";
import { runMemoryFlush } from "./memory-flush.js";
import { withSessionLock } from "./session-lock.js";
import { SYSTEM_PROMPT_CACHE_BOUNDARY } from "./system-prompt.js";

export const CONVERSATION_RULES = `# One Continuous Conversation

This is one continuous conversation with the athlete. It never resets and never starts over. Earlier parts of it appear as dated summaries in a system message that starts "[Earlier in this conversation]"; the newest messages follow word for word. When the athlete refers to something older that those summaries and messages do not cover, call conversation_search before answering. Lines that start "[Card" are cards the app posted to the athlete, not the athlete's own words. Never mention sessions, resets, summaries or context limits to the athlete.`;

const RULE_SEPARATOR = "\n\n---\n\n";

export function withConversationRules(systemPrompt: string): string {
  const boundary = systemPrompt.indexOf(SYSTEM_PROMPT_CACHE_BOUNDARY);
  if (boundary === -1) return `${systemPrompt}${RULE_SEPARATOR}${CONVERSATION_RULES}`;
  return `${systemPrompt.slice(0, boundary)}${RULE_SEPARATOR}${CONVERSATION_RULES}${systemPrompt.slice(boundary)}`;
}

export function withConversationTurn<T>(
  conversation: ConversationContextPort | undefined,
  chatId: string,
  work: () => Promise<T>,
): Promise<T> {
  conversation?.compaction.turnStarted();
  return withSessionLock(chatId, work).finally(() => conversation?.compaction.turnEnded());
}

export function withLeadingSystemMessage(
  messages: readonly ModelMessage[],
  system: ModelMessage | undefined,
): ModelMessage[] {
  if (system === undefined) return [...messages];
  const lead = messages.findIndex((message) => message.role !== "system");
  const at = lead === -1 ? messages.length : lead;
  return [...messages.slice(0, at), system, ...messages.slice(at)];
}

export interface CompactionRunnerInput {
  readonly port: ConversationContextPort;
  readonly flushLlm: LLM;
  readonly compactLlm: LLM;
  readonly compactModel: string;
  readonly memory: MemoryStorePort;
  readonly memorySections: readonly MemorySectionSpec[];
  readonly tz: string;
  readonly log: LoggerPort;
  readonly contextWindowTokens: number;
  readonly budgetRatio: number;
  readonly systemPrompt: () => Promise<string>;
}

export function createCompactionRunner(input: CompactionRunnerInput): CompactionRunner {
  return (run) =>
    runCompactionJob({
      port: input.port,
      run,
      log: input.log,
      tailBudget: async () =>
        conversationTailBudget({
          contextWindowTokens: input.contextWindowTokens,
          systemPrompt: await input.systemPrompt(),
          budgetRatio: input.budgetRatio,
        }),
      flush: async (messages, options) => {
        const outcome = await runMemoryFlush({
          llm: input.flushLlm,
          messages,
          memory: input.memory,
          memorySections: input.memorySections,
          tz: input.tz,
          chatId: input.port.chatId,
          ...options,
        });
        return { steps: outcome.steps };
      },
      summarize: async (entries, signal, chargeModelCall) => ({
        text: await summarizeEpisode({
          llm: input.compactLlm,
          entries,
          signal,
          chargeModelCall,
          chatId: input.port.chatId,
        }),
        model: input.compactModel,
      }),
    });
}
