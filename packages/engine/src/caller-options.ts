import type { JSONValue } from "ai";
import { isAstraModelId } from "@enduragent/coach-contract/model-catalog";
import type { GenerateOpts } from "./llm-types.js";

export const ASTRA_MAX_OUTPUT_TOKENS = 128_000;
export const FREE_COACH_MAX_OUTPUT_TOKENS = 8_192;

export function openAiHonoursReasoningEffort(model: string): boolean {
  return (
    isAstraModelId(model) ||
    model.startsWith("o1") ||
    model.startsWith("o3") ||
    model.startsWith("o4-mini") ||
    (model.startsWith("gpt-5") && !model.startsWith("gpt-5-chat"))
  );
}

export function coachTextUsesLowEffort(provider: string, model: string): boolean {
  return (
    (provider === "openai" && openAiHonoursReasoningEffort(model)) || provider === "codex-agent"
  );
}

function coachTextLowEffort(
  provider: string,
  model: string,
  caller: GenerateOpts["caller"],
): boolean {
  return caller === "coach-text" && coachTextUsesLowEffort(provider, model);
}

export function callerProviderOptions(
  provider: string,
  model: string,
  caller: GenerateOpts["caller"],
): Record<string, Record<string, JSONValue>> | undefined {
  const astra = provider === "openai" && isAstraModelId(model);
  const low = provider === "openai" && coachTextLowEffort(provider, model, caller);
  if (!astra && !low) return undefined;
  return {
    openai: {
      ...(astra ? { forceReasoning: true } : {}),
      ...(low ? { reasoningEffort: "low" } : {}),
    },
  };
}

export function modelMaxOutputTokens(
  provider: string,
  model: string,
  requested: number | undefined,
): number | undefined {
  return provider === "openai" && isAstraModelId(model)
    ? Math.min(requested ?? ASTRA_MAX_OUTPUT_TOKENS, ASTRA_MAX_OUTPUT_TOKENS)
    : requested;
}

export function codexAgentEffort<Effort extends string>(
  caller: GenerateOpts["caller"],
  configured: Effort | undefined,
): Effort | "low" | undefined {
  return coachTextLowEffort("codex-agent", "", caller) ? "low" : configured;
}

export function callerCanUseTools(caller: GenerateOpts["caller"]): boolean {
  return caller !== "compact" && caller !== "intent-translation";
}

export function keylessBridgeCaller(caller: GenerateOpts["caller"]): GenerateOpts["caller"] {
  return caller === "coach-text" || caller === "connection-check" ? "intent-translation" : caller;
}
