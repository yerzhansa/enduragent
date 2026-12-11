import {
  LlmProviderSchema,
  usageEventModel,
  type ResolvedModelProfile,
  type UsageEvent,
} from "@enduragent/coach-contract";
import { turnFailureKind, type UsageLedgerLine, type UsagePort } from "@enduragent/engine";

const MAX_TOKENS = 100_000_000;
const MAX_DURATION_MS = 86_400_000;

function bounded(value: number | undefined, max: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.round(value), max);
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
