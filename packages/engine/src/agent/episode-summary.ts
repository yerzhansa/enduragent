import type { ModelMessage } from "ai";
import type { LLM } from "../llm.js";
import { messageText } from "../sport/model-message.js";
import { truncateUtf16Safe } from "../text-truncate.js";
import { auditSummaryQuality } from "./compaction.js";
import type { ContextEntry } from "./conversation-context.js";

export const EPISODE_PROMPT_VERSION = 1;
export const EPISODE_MAX_CHARS = 4_000;
export const EPISODE_SUMMARY_TIMEOUT_MS = 120_000;
export const DIGEST_ATHLETE_TEXT_CHARS = 160;

const EPISODE_MAX_OUTPUT_TOKENS = 1_000;
const TRUNCATED_MARKER = "\n[Truncated]";

export const EPISODE_SUMMARY_SYSTEM_PROMPT = `You write the durable record of one stretch of an endurance coach's conversation with an athlete. The messages below are about to leave the coach's context window. Your summary is the only part of them the coach will see again, so write what the coach needs to keep coaching this athlete well.

Every turn, the coach separately receives the athlete's memory sections, the current Plan and the last 14 days of training numbers. Do not repeat those: leave out fitness, fatigue, form, load, power, heart rate and other training numbers, memory facts and the Plan's contents, unless a number is part of something the athlete or coach decided or asked to remember.

Keep, each with its date (from the [YYYY-MM-DD] markers):
- what the coach promised or committed to do;
- Plan or workout changes the coach proposed and whether the athlete approved, declined or left them open;
- the athlete's preferences and constraints;
- injuries, niggles, illness and how they were developing;
- open questions on either side;
- anything the athlete asked the coach to remember.

Write plain English facts, never invent anything, and copy dates and quoted words exactly. Use exactly these five headings, in this order, and write "None." under a heading with nothing to keep:
## Athlete Profile (preferences, constraints, injuries and niggles, things to remember)
## Training Status (Plan or workout changes proposed or approved, with dates)
## Coach Stance (what the coach committed to or recommended)
## Discussion Context (what was discussed, with dates)
## Pending Questions (open questions on either side)

Stay under 3,500 characters.`;

export class EpisodeSummaryFailedError extends Error {
  constructor(readonly reason: "audit" | "empty") {
    super(`episode summary failed: ${reason}`);
    this.name = "EpisodeSummaryFailedError";
  }
}

export class MaintenanceBudgetExhaustedError extends Error {
  constructor() {
    super("maintenance model call budget is spent for today");
    this.name = "MaintenanceBudgetExhaustedError";
  }
}

export function capEpisodeText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= EPISODE_MAX_CHARS) return trimmed;
  return truncateUtf16Safe(trimmed, EPISODE_MAX_CHARS - TRUNCATED_MARKER.length) + TRUNCATED_MARKER;
}

function entryLines(entry: ContextEntry): string[] {
  return entry.messages.flatMap((message: ModelMessage) => {
    const text = messageText(message).trim();
    return text === "" ? [] : [`[${entry.localDay}] ${message.role}: ${text}`];
  });
}

export function episodeTranscript(entries: readonly ContextEntry[]): string {
  return entries.flatMap(entryLines).join("\n");
}

export async function summarizeEpisode(input: {
  readonly llm: LLM;
  readonly entries: readonly ContextEntry[];
  readonly signal: AbortSignal;
  readonly chargeModelCall: () => boolean;
  readonly chatId?: string;
}): Promise<string> {
  const generate = async (content: string): Promise<string> => {
    if (!input.chargeModelCall()) throw new MaintenanceBudgetExhaustedError();
    const { text } = await input.llm.generate({
      system: EPISODE_SUMMARY_SYSTEM_PROMPT,
      messages: [{ role: "user", content }],
      maxOutputTokens: EPISODE_MAX_OUTPUT_TOKENS,
      deadlineMs: EPISODE_SUMMARY_TIMEOUT_MS,
      caller: "compact",
      ...(input.chatId === undefined ? {} : { chatId: input.chatId }),
      signal: input.signal,
    });
    return capEpisodeText(text);
  };
  const first = await generate(
    `Summarize these conversation messages.\n\n${episodeTranscript(input.entries)}`,
  );
  const audit = auditSummaryQuality(first);
  if (audit.ok) return first;
  const second = await generate(
    `Restructure this summary so it has ALL required headings (${audit.missing.join(", ")}), keeping every fact and date.\n\n${first}`,
  );
  if (second === "") throw new EpisodeSummaryFailedError("empty");
  if (!auditSummaryQuality(second).ok) throw new EpisodeSummaryFailedError("audit");
  return second;
}

function digestLines(entry: ContextEntry): string[] {
  const { athleteText, planReference, decision } = entry.facts;
  const lines: string[] = [];
  if (athleteText !== undefined && athleteText.trim() !== "") {
    const flat = athleteText.replace(/\s+/gu, " ").trim();
    lines.push(`- Athlete: ${truncateUtf16Safe(flat, DIGEST_ATHLETE_TEXT_CHARS)}`);
  }
  if (planReference !== undefined) lines.push(`- Plan: ${planReference}`);
  if (decision !== undefined) lines.push(`- Decision: ${decision}`);
  return lines;
}

export function buildDigest(entries: readonly ContextEntry[]): string {
  const lines: string[] = [];
  let day: string | undefined;
  for (const entry of entries) {
    const facts = digestLines(entry);
    if (facts.length === 0) continue;
    if (entry.localDay !== day) {
      day = entry.localDay;
      lines.push(`[${day}]`);
    }
    lines.push(...facts);
  }
  const heading = "Digest of this stretch (no summary was written):";
  const kept: string[] = [heading];
  let length = heading.length;
  for (const [index, line] of lines.entries()) {
    const notice = `\n… ${lines.length - index} more lines left out`;
    if (length + 1 + line.length + notice.length > EPISODE_MAX_CHARS) {
      kept.push(notice.slice(1));
      return kept.join("\n");
    }
    kept.push(line);
    length += 1 + line.length;
  }
  return lines.length === 0 ? `${heading}\nNo athlete messages.` : kept.join("\n");
}
