import { isKeylessProvider, type AgentErrorKind } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import type { FreeCoachCreditAnswer, FreeCoachModelAnswer } from "../free-coach-port.js";
import type { EngineLlmProvider, FailureReason } from "../host-ports.js";

export const TAINTED_BY_WRITES_MESSAGE = msg("coach.fallback.writesSaved");
export const STEP_LIMIT_TRUNCATION_MESSAGE = msg("coach.fallback.stepLimit");
export const PROTOCOL_FAILURE_MESSAGE = msg("chat.notice.protocolFailure");
export const SAVED_INFORMATION_UNVERIFIED_MESSAGE = msg("chat.notice.savedUnverified");
export const NOTE_SAVED_MESSAGE = msg("coach.error.noteSaved");
export const NOTE_SAVED_REPLY_CUT_MESSAGE = msg("coach.error.noteSavedReplyCut");
export const DISK_FULL_NOTE = msg("coach.history.diskFull");
export const WORKOUT_PREPARATION_FAILED_MESSAGE = msg("coach.workoutPreparation.failed");
export const WORKOUT_PREPARATION_PREPARED_MESSAGE = msg("coach.workoutPreparation.prepared");
export const WORKOUT_PREPARATION_SAVED_INFORMATION_FAILED_MESSAGE = msg(
  "coach.workoutPreparation.savedInformationFailed",
);

export function coachReplyMessage(input: {
  readonly reply: string;
  readonly message?: Message;
  readonly reset: boolean;
  readonly unsaved: boolean;
}): Message | undefined {
  if (input.message?.key === STEP_LIMIT_TRUNCATION_MESSAGE.key) {
    if (input.reset && input.unsaved) return msg("coach.history.resetUnsavedStepLimit");
    if (input.reset) return msg("coach.history.resetStepLimit");
    if (input.unsaved) return msg("coach.history.unsavedStepLimit");
  }
  const vars = { reply: input.reply };
  if (input.reset && input.unsaved) return msg("coach.history.resetUnsavedReply", vars);
  if (input.reset) return msg("coach.history.resetReply", vars);
  if (input.unsaved) return msg("coach.history.unsavedReply", vars);
  return input.message;
}

export type TurnFailure = FailureReason | "budget" | "cut";

export interface TurnFailureRoute {
  readonly provider: EngineLlmProvider;
  readonly claudeCliBilling: "subscription" | "api-key" | undefined;
}

export interface TurnFailurePresentation {
  readonly kind: AgentErrorKind;
  readonly message: Message;
}

const PROVIDER_NAMES = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  "openai-codex": "ChatGPT",
  "claude-cli": "Claude Code",
  "codex-agent": "Codex",
  deepseek: "DeepSeek",
  qwen: "Qwen",
  minimax: "MiniMax",
  kimi: "Kimi",
  zai: "Z.AI",
  openrouter: "OpenRouter",
  "enduragent-free": "Free Coach",
} as const satisfies Record<EngineLlmProvider, string>;

const UNKNOWN_FAILURE = { kind: "unknown", message: msg("coach.error.unknown") } as const;

const FREE_COACH_UNAVAILABLE = {
  kind: "free-coach-unavailable",
  message: UNKNOWN_FAILURE.message,
} as const;

const PRODUCT = { product: "Enduragent" } as const;

export interface FreeCoachAnswers {
  readonly credits?: FreeCoachCreditAnswer;
  readonly model?: FreeCoachModelAnswer;
}

export function presentFreeCoachFailure(
  failure: TurnFailure,
  answers: FreeCoachAnswers = {},
): TurnFailurePresentation | undefined {
  switch (failure) {
    case "auth":
      return {
        kind: "free-coach-other-device",
        message: msg("coach.error.freeCoachOtherDevice", PRODUCT),
      };
    case "payment_required":
      if (answers.credits === "used-up") {
        return {
          kind: "free-coach-credits",
          message: msg("coach.error.freeCoachCredits", PRODUCT),
        };
      }
      return answers.credits === "not-enough"
        ? { kind: "free-coach-credits", message: msg("coach.error.freeCoachNotEnough", PRODUCT) }
        : FREE_COACH_UNAVAILABLE;
    case "model_unavailable":
      return answers.model === "changed"
        ? { kind: "model-unavailable", message: UNKNOWN_FAILURE.message }
        : FREE_COACH_UNAVAILABLE;
    default:
      return undefined;
  }
}

function signedOut(provider: string): TurnFailurePresentation {
  return { kind: "subscription-signed-out", message: msg("coach.error.reauthSetup", { provider }) };
}

function signsInWithSubscription(route: TurnFailureRoute): boolean {
  if (route.provider === "claude-cli") return route.claudeCliBilling !== "api-key";
  return isKeylessProvider(route.provider);
}

export function presentTurnFailure(
  failure: TurnFailure,
  route: TurnFailureRoute,
): TurnFailurePresentation {
  const provider = PROVIDER_NAMES[route.provider];
  const freeCoach =
    route.provider === "enduragent-free" ? presentFreeCoachFailure(failure) : undefined;
  if (freeCoach !== undefined) return freeCoach;
  switch (failure) {
    case "rate_limit":
      return {
        kind: "rate_limit",
        message: signsInWithSubscription(route)
          ? msg("coach.error.rateLimit")
          : msg("coach.error.keyRateLimited"),
      };
    case "reauth":
      return signedOut(PROVIDER_NAMES["openai-codex"]);
    case "auth":
      return signsInWithSubscription(route)
        ? signedOut(provider)
        : { kind: "provider-auth", message: msg("coach.error.providerCredentials") };
    case "server_error":
    case "network":
    case "timeout":
      return { kind: "provider-down", message: msg("coach.error.providerDown") };
    case "payment_required":
      if (route.provider === "openrouter") {
        return {
          kind: "openrouter-credits",
          message: msg("coach.error.openRouterCredits", { openrouter: provider }),
        };
      }
      return isKeylessProvider(route.provider)
        ? UNKNOWN_FAILURE
        : { kind: "provider-credits", message: msg("coach.error.providerCredits", { provider }) };
    case "free_data_policy":
      return { kind: "openrouter-free-data-policy", message: UNKNOWN_FAILURE.message };
    case "model_unavailable":
      return {
        kind: "model-unavailable",
        message: msg("coach.error.modelUnavailable", { provider }),
      };
    case "invalid_request":
      return {
        kind: "provider-refused",
        message: msg("coach.error.providerRefused", { provider }),
      };
    case "cut":
      return { kind: "reply-cut", message: msg("coach.error.replyCut") };
    case "budget":
    case "overflow":
    case "unknown":
      return UNKNOWN_FAILURE;
  }
}
