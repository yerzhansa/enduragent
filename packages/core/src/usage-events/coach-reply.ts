import {
  LlmProviderSchema,
  usageEventModel,
  type ResolvedModelProfile,
  type UsageEvent,
} from "@enduragent/coach-contract";
import { turnFailureKind, type UsageLedgerLine, type UsagePort } from "@enduragent/engine";

const MAX_TOKENS = 100_000_000;
const MAX_DURATION_MS = 86_400_000;
const MAX_STEPS = 1000;

function bounded(value: number | undefined, max: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.round(value), max);
}

function reported<Field extends string>(
  field: Field,
  value: number | undefined,
  max: number,
): Partial<Record<Field, number>> {
  return value === undefined
    ? {}
    : ({ [field]: bounded(value, max) } as Partial<Record<Field, number>>);
}

export function coachReplyFinishedEvent(
  line: UsageLedgerLine,
  chat: ResolvedModelProfile,
): UsageEvent | undefined {
  if (line.kind !== "turn") return undefined;
  const provider = LlmProviderSchema.safeParse(line.provider);
  if (!provider.success) return undefined;
  const inCatalog =
    chat.kind === "catalog" && chat.provider === provider.data && chat.model === line.model;
  const outcome =
    line.outcome === "ok" ? "completed" : line.errorClass === "aborted" ? "stopped" : "failed";
  const errorKind =
    outcome === "failed" ? (turnFailureKind(line.errorClass ?? "unknown") ?? "other") : null;
  return {
    name: "coach_reply_finished",
    properties: {
      provider: provider.data,
      model: usageEventModel(line.model, inCatalog),
      input_tokens: bounded(line.inputTokens, MAX_TOKENS),
      output_tokens: bounded(line.outputTokens, MAX_TOKENS),
      duration_ms: bounded(line.durationMs, MAX_DURATION_MS),
      outcome,
      ...(errorKind === null ? {} : { error_kind: errorKind }),
      ...reported("steps", line.steps, MAX_STEPS),
      ...reported("cache_read_tokens", line.cacheReadTokens, MAX_TOKENS),
      ...reported("cache_write_tokens", line.cacheWriteTokens, MAX_TOKENS),
    },
  };
}

export function usagePortWithCoachReplies(
  port: UsagePort,
  chat: ResolvedModelProfile,
  onCoachReplyFinished: ((event: UsageEvent) => void) | undefined,
): UsagePort {
  if (onCoachReplyFinished === undefined) return port;
  return {
    ...port,
    append(line) {
      port.append(line);
      const event = coachReplyFinishedEvent(line, chat);
      if (event !== undefined) onCoachReplyFinished(event);
    },
  };
}
