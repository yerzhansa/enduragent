import { asSchema } from "@ai-sdk/provider-utils";
import type { TurnEvent } from "@enduragent/coach-contract";
import type { Phrasebook } from "@enduragent/i18n/messages";
import type { ModelMessage, ToolSet } from "ai";
import type { FreeCoachPort } from "../free-coach-port.js";
import type { EngineConfig, EngineHostPorts } from "../host-ports.js";
import {
  presentFreeCoachFailure,
  NOTE_SAVED_MESSAGE,
  NOTE_SAVED_REPLY_CUT_MESSAGE,
  presentTurnFailure,
  type TurnFailure,
  type TurnFailurePresentation,
} from "./coach-agent-copy.js";
import { EMPTY_PROVENANCE } from "../provenance.js";
import { ReplyCutError } from "../reply-end.js";
import { renderGarminAttribution } from "./garmin-attribution.js";
import { estimatePromptTokens, estimateTokens } from "./token-utils.js";
import type { TurnWriteRecord } from "./turn-context.js";
import { savedOnlyNotes } from "./turn-write-outcomes.js";

export interface TurnRequestSize {
  readonly messages: ModelMessage[];
  readonly systemPrompt: string;
  readonly tools: ToolSet;
}

export function keptReply(text: string, writes: TurnWriteRecord): KeptReply | undefined {
  const noteSaved = savedOnlyNotes(writes);
  const hasWords = renderGarminAttribution(text, EMPTY_PROVENANCE).trim() !== "";
  return hasWords || noteSaved ? { text: hasWords ? text : "", noteSaved } : undefined;
}

export interface TurnFailureInput {
  readonly config: EngineConfig;
  readonly english: Promise<Phrasebook>;
  readonly freeCoach: FreeCoachPort | undefined;
}

export interface FailedTurn {
  readonly turnId: string;
  readonly chatId: string;
  readonly request: () => TurnRequestSize;
}

export interface KeptReply {
  readonly text: string;
  readonly noteSaved: boolean;
}

const FREE_COACH = "enduragent-free";

export function turnFailureOf(
  err: unknown,
  classify: EngineHostPorts["classifyFailure"],
  provider: EngineConfig["models"]["chat"]["provider"],
): TurnFailure {
  if (err instanceof Error && err.name === "TurnBudgetExceededError") return "budget";
  if (err instanceof ReplyCutError) return "cut";
  return classify(err, provider);
}

function toolTokens(tools: ToolSet): number {
  return Object.entries(tools).reduce((sum, [name, tool]) => {
    let schema: unknown = null;
    try {
      schema = asSchema(tool.inputSchema).jsonSchema;
    } catch {
      schema = null;
    }
    return sum + estimateTokens(`${name}\n${tool.description ?? ""}\n${JSON.stringify(schema)}`);
  }, 0);
}

export function estimateRequestTokens({ messages, systemPrompt, tools }: TurnRequestSize): number {
  return estimatePromptTokens({ messages, systemPrompt }) + toolTokens(tools);
}

async function answerOf<T>(ask: (() => Promise<T>) | undefined, fallback: T): Promise<T> {
  if (ask === undefined) return fallback;
  try {
    return await ask();
  } catch {
    return fallback;
  }
}

async function freeCoachPresentation(
  input: TurnFailureInput,
  failure: TurnFailure,
  turn: FailedTurn,
): Promise<TurnFailurePresentation | undefined> {
  const port = input.freeCoach;
  if (failure === "auth") {
    try {
      port?.keyRefused({ key: input.config.llm.apiKey });
    } catch {
      return presentFreeCoachFailure(failure);
    }
  }
  if (failure === "payment_required") {
    const ask =
      port && (() => port.paymentRequired({ promptTokens: estimateRequestTokens(turn.request()) }));
    return presentFreeCoachFailure(failure, { credits: await answerOf(ask, "unavailable") });
  }
  if (failure === "model_unavailable") {
    const model = input.config.models.chat.model;
    const ask = port && (() => port.modelFailed({ model }));
    return presentFreeCoachFailure(failure, { model: await answerOf(ask, "unchanged") });
  }
  return presentFreeCoachFailure(failure);
}

export async function createTurnErrorEvent(
  input: TurnFailureInput,
  failure: TurnFailure,
  turn: FailedTurn & Partial<KeptReply>,
) {
  const errorClass: Extract<TurnEvent, { type: "error" }>["error_class"] =
    failure === "budget" ||
    failure === "overflow" ||
    failure === "timeout" ||
    failure === "rate_limit"
      ? failure
      : "unknown";
  const route = {
    provider: input.config.models.chat.provider,
    claudeCliBilling: input.config.llm.claudeCli?.billing,
  };
  const hasText = /\S/u.test(turn.text ?? "");
  const shown = failure === "network" && hasText ? "cut" : failure;
  const freeCoach =
    route.provider === FREE_COACH ? await freeCoachPresentation(input, shown, turn) : undefined;
  const { kind, message: cause } = freeCoach ?? presentTurnFailure(shown, route);
  const saved = hasText ? NOTE_SAVED_REPLY_CUT_MESSAGE : NOTE_SAVED_MESSAGE;
  const message = turn.noteSaved === true ? saved : cause;
  return {
    type: "error" as const,
    turnId: turn.turnId,
    chatId: turn.chatId,
    error_class: errorClass,
    kind,
    message,
    athleteMessage: (await input.english).say(message),
  };
}

export function reportFreeCoachReply(
  input: Pick<TurnFailureInput, "config" | "freeCoach">,
  costUsd: number | undefined,
): void {
  if (input.config.models.chat.provider !== FREE_COACH) return;
  try {
    input.freeCoach?.replyFinished({ costUsd });
  } catch {
    return;
  }
}
