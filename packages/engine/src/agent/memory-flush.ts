import { tool, zodSchema, stepCountIs } from "ai";
import type { ModelMessage } from "ai";
import { z } from "zod";
import type { MemorySectionSpec } from "../sport.js";
import type { MemoryStorePort } from "../host-ports.js";
import { createLedgerAppendTool } from "../sport/memory-tools.js";
import type { LLM } from "../llm.js";
import type { GenerateResult } from "../sport.js";
import type { TurnBudget } from "./turn-budget.js";
import { warnOrphanSections } from "../sport/orphan-sections.js";
import {
  EMPTY_PROVENANCE,
  provenanceOfMessages,
  unionProvenance,
  type SourceProvenance,
} from "../provenance.js";
import {
  HOW_TO_COPY_A_NOTE,
  HOW_TO_READ_THE_NOTES,
  SEND_ONLY_WHAT_IS_NEW,
} from "../sport/memory-parts.js";
import { todayInTZ } from "../sport/user-time.js";
import { wrapAthleteContextFence } from "./prompt-fence.js";
import { ATHLETE_CONTEXT_MAX_CHARS } from "./system-prompt.js";
import { amountShown, keepingUnseenText, type ShownText } from "./unseen-text.js";

export const SOFT_THRESHOLD_RATIO = 0.8;

export const FLUSH_COOLDOWN_MESSAGES = 5;

export function shouldRunMemoryFlush(params: {
  estimatedTokens: number;
  tokenBudget: number;
  lastFlushMessageCount: number;
  currentMessageCount: number;
}): boolean {
  if (params.currentMessageCount - params.lastFlushMessageCount < FLUSH_COOLDOWN_MESSAGES) {
    return false;
  }
  return params.estimatedTokens > params.tokenBudget * SOFT_THRESHOLD_RATIO;
}

export function archiveMessagesAfter(
  pending: readonly ModelMessage[],
  archive: readonly ModelMessage[],
): ModelMessage[] {
  const last = pending.at(-1);
  if (last === undefined) return [...archive];
  const lastKey = JSON.stringify(last);
  return archive.slice(archive.findIndex((message) => JSON.stringify(message) === lastKey) + 1);
}

export const FLUSH_ZERO_WRITE_MIN_MESSAGES = 4;
export const FLUSH_MAX_STEPS = 5;
export const FLUSH_SHRINK_MIN_CHARS = 200;
export const FLUSH_SHRINK_RATIO = 0.7;

export const MEMORY_SECTION_BUDGET_CHARS = 1500;

export interface MemoryFlushOutcome {
  writes: number;
  ledgerAppends: number;
  steps: number;
  finishReason: GenerateResult["finishReason"];
  usage: GenerateResult["usage"];
  shrunkSections: Array<{ section: string; beforeChars: number; afterChars: number }>;
}

const MEMORY_FLUSH_SYSTEM_PROMPT = `You are reviewing a conversation to extract and save important athlete
information before it is summarized. Use the memory_write tool to save
details into the appropriate section. Each section is fully replaced on
write, so include ALL current facts for that section, not just new ones. The
request names the sections, if there are any, where a save works in another way.
Use the ledger_append tool to record dated events (decisions, overrides,
illness, experiment outcomes); ledger entries are appended, never replaced.`;

function renderCurrentMemory(memory: MemoryStorePort): { fenced: string; shown: ShownText } {
  const current = memory.getContextWithProvenance?.() ?? { text: memory.getContext() };
  const text = current.text || "No athlete data stored yet.";
  const shown = { text, maxChars: ATHLETE_CONTEXT_MAX_CHARS };
  return { fenced: wrapAthleteContextFence(shown), shown };
}

function sectionsNotShownInFull(shown: ShownText, sections: readonly MemorySectionSpec[]): string {
  const namesOf = (amount: "start" | "none"): string =>
    sections
      .filter(({ name }) => amountShown(shown, name) === amount)
      .map(({ name }) => name)
      .join(", ");
  const cut = namesOf("start");
  const notShown = namesOf("none");
  const exceptions = [
    cut &&
      `- Only the start is shown: ${cut}. A save replaces that start and nothing else: include ALL facts that you see there and that still hold, and the new ones. The rest stays stored below your text: do not repeat it and do not guess it.`,
    notShown &&
      `- Not shown at all: ${notShown}. A save is added on top of the stored notes and removes nothing: ${SEND_ONLY_WHAT_IS_NEW}.`,
  ].filter((exception) => exception !== "");
  if (exceptions.length === 0) return "";
  return `\nThe memory below is too long to show in full. For these sections this rule counts instead:\n${exceptions.join("\n")}\n`;
}

function buildFlushUserPrompt(
  sections: readonly MemorySectionSpec[],
  { fenced, shown }: { readonly fenced: string; readonly shown: ShownText },
  today: string,
): string {
  const sectionList = sections.map((s) => `- "${s.name}": ${s.description}`).join("\n");
  const example =
    sections.find((s) => s.factExample !== undefined)?.factExample ??
    "- FTP 252W (athlete, 2026-06-08)";
  return `Review the new conversation messages above and save athlete details to
structured memory sections. The current memory is shown below; write each
section that has new or updated information.

Write to these sections using memory_write:
${sectionList}

For each section you write, include ALL current facts for that section
(both from memory and from the conversation). This fully replaces the
section content — omitted facts will be lost.
${sectionsNotShownInFull(shown, sections)}
Dating discipline for durable facts:
- Append "(<source>, <YYYY-MM-DD>)" to each material fact — who stated it
  (athlete, coach, intervals.icu) and the date it was last confirmed.
  Example: "${example}".
- When carrying an unchanged fact forward, keep its existing source and date;
  re-date a fact only when this conversation re-confirmed it.
- If a fact's date is more than 6 months before today, keep the fact and
  append "(re-confirm)" so it can be verified with the athlete.
- Never write "_updated:" lines yourself; the system stamps each section's
  update date automatically.

${HOW_TO_READ_THE_NOTES}

${HOW_TO_COPY_A_NOTE}

Keep each section under ~${MEMORY_SECTION_BUDGET_CHARS} characters. When a
section would grow past that, do NOT let it balloon: move the dated or episodic
detail (specific workouts, day-by-day observations, one-off events) out to the
event ledger (ledger_append), and keep only the current durable facts in the
section itself. Nothing is dropped — ledger entries stay reachable through
memory_query.

Today is ${today}.

Also record dated events in the permanent event ledger using ledger_append:
- decisions made with the athlete, with the rationale
- times the athlete overrode, declined, or changed a recommendation
- illness, injury, or pain mentions (acute ones count — they need no memory section)
- experiment outcomes (what was tried, what happened)
Date each event (YYYY-MM-DD) with the day it happened, which may be earlier
than today. Record only events from this conversation; never re-record
events that earlier reviews already saved.

Only write sections that have new or changed information.

Current memory:

${fenced}`;
}

function createFlushMemoryWriteTool(
  memory: Pick<MemoryStorePort, "writeSection">,
  sections: readonly MemorySectionSpec[],
  provenanceFor: (section: string) => SourceProvenance,
  beforeWrite: () => Promise<void>,
  onWrite: () => void,
) {
  const sectionNames = sections.map((s) => s.name) as [string, ...string[]];
  return tool({
    description:
      "Write to a memory section (replaces its content, unless the request says that a save to it works in another way)",
    inputSchema: zodSchema(
      z.object({
        section: z.enum(sectionNames).describe("Which section to write"),
        content: z
          .string()
          .describe(
            "Complete section content — include ALL facts for this section, unless the request asks only for what is new",
          ),
      }),
    ),
    execute: async (input: { section: string; content: string }) => {
      await beforeWrite();
      memory.writeSection(input.section, input.content, "flush", provenanceFor(input.section));
      onWrite();
      return { saved: true };
    },
  });
}

export const CHRONIC_KEYWORDS = [
  "hypertension",
  "diabetes",
  "asthma",
  "chronic",
  "lisinopril",
  "metformin",
  "statins",
  "long-term",
  "medication",
] as const;

function scanForStuckChronic(memory: MemoryStorePort): void {
  const cyclingHistory = memory.readSection("cycling-history");
  if (!cyclingHistory) return;
  const lower = cyclingHistory.toLowerCase();
  const matches = CHRONIC_KEYWORDS.filter((k) => lower.includes(k));
  if (matches.length === 0) return;
  console.warn(
    JSON.stringify({
      event: "chronic_facts_stuck_in_cycling_history",
      matchCount: matches.length,
      hint: "Run another memory_flush; if persists, manually move to medical-history",
    }),
  );
}

function requireOfferedTools(
  asked: readonly string[],
  offered: GenerateResult["toolsOffered"],
): void {
  const missing = asked.filter((name) => offered?.includes(name) === false);
  if (missing.length > 0) {
    throw new Error(`The memory save got no tools to save with: ${missing.join(", ")}`);
  }
}

export async function runMemoryFlush(params: {
  llm: LLM;
  messages: ModelMessage[];
  memory: MemoryStorePort;
  memorySections: readonly MemorySectionSpec[];
  tz?: string;
  budget?: Pick<TurnBudget, "chargeGenerateCall">;
  turnId?: string;
  chatId?: string;
  signal?: AbortSignal;
  maxSteps?: number;
  beforeWrite?: () => Promise<void>;
  onStepFinish?: () => void;
}): Promise<MemoryFlushOutcome> {
  if (params.memorySections.length === 0) {
    throw new Error(
      "runMemoryFlush requires at least one memory section. " +
        "Pass getEffectiveSections(sport) — Core's shared sections guarantee non-empty.",
    );
  }
  let writes = 0;
  let ledgerAppends = 0;
  const today = todayInTZ(params.tz ?? "UTC");
  const currentMemory = renderCurrentMemory(params.memory);
  const conversationProvenance = provenanceOfMessages(params.messages);
  const beforeWrite = async (): Promise<void> => params.beforeWrite?.();
  const beforeChars = new Map(
    params.memorySections.map((s) => [s.name, (params.memory.readSection(s.name) ?? "").length]),
  );
  const flushTools = {
    memory_write: createFlushMemoryWriteTool(
      keepingUnseenText(params.memory, currentMemory.shown, today),
      params.memorySections,
      (section) =>
        unionProvenance(
          conversationProvenance,
          params.memory.provenanceForSection?.(section) ?? EMPTY_PROVENANCE,
        ),
      beforeWrite,
      () => {
        writes++;
      },
    ),
    ledger_append: createLedgerAppendTool(
      params.memory,
      "flush",
      () => conversationProvenance,
      () => {
        ledgerAppends++;
      },
      beforeWrite,
    ),
  };

  params.budget?.chargeGenerateCall();
  const result = await params.llm.generate({
    system: MEMORY_FLUSH_SYSTEM_PROMPT,
    messages: [
      ...params.messages,
      {
        role: "user" as const,
        content: buildFlushUserPrompt(params.memorySections, currentMemory, today),
      },
    ],
    tools: flushTools,
    stopWhen: stepCountIs(params.maxSteps ?? FLUSH_MAX_STEPS),
    maxSteps: params.maxSteps ?? FLUSH_MAX_STEPS,
    caller: "flush",
    turnId: params.turnId,
    ...(params.chatId === undefined ? {} : { chatId: params.chatId }),
    signal: params.signal,
    ...(params.onStepFinish === undefined ? {} : { onStepUsage: () => params.onStepFinish?.() }),
  });
  requireOfferedTools(Object.keys(flushTools), result.toolsOffered);

  scanForStuckChronic(params.memory);
  warnOrphanSections(params.memory, params.memorySections);

  const shrunkSections: MemoryFlushOutcome["shrunkSections"] = [];
  for (const spec of params.memorySections) {
    const before = beforeChars.get(spec.name) ?? 0;
    const after = (params.memory.readSection(spec.name) ?? "").length;
    if (before >= FLUSH_SHRINK_MIN_CHARS && after < before * FLUSH_SHRINK_RATIO) {
      shrunkSections.push({ section: spec.name, beforeChars: before, afterChars: after });
      console.warn(
        JSON.stringify({
          event: "memory_flush_section_shrunk",
          section: spec.name,
          beforeChars: before,
          afterChars: after,
        }),
      );
    }
  }

  if (
    writes === 0 &&
    ledgerAppends === 0 &&
    params.messages.length >= FLUSH_ZERO_WRITE_MIN_MESSAGES
  ) {
    console.warn(
      JSON.stringify({
        event: "memory_flush_zero_writes",
        messageCount: params.messages.length,
        finishReason: result.finishReason,
        outputTokens: result.usage.outputTokens ?? null,
      }),
    );
  }

  return {
    writes,
    ledgerAppends,
    steps: result.steps ?? 1,
    finishReason: result.finishReason,
    usage: result.usage,
    shrunkSections,
  };
}
