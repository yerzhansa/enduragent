import { APICallError } from "@ai-sdk/provider";
import { isProviderAuthFailure } from "@enduragent/engine";
import { readRefreshFailureReason } from "../auth/refresh-failure.js";
import { classifyFreeCoachFailure } from "./free-coach-failure.js";
import type { LlmProvider } from "../runtime-config.js";

const OVERFLOW_MESSAGE_PATTERNS = [
  "context_length",
  "context window",
  "maximum context",
  "token limit",
  "too many tokens",
  "content_too_large",
  "prompt is too long",
  "exceeds the maximum",
  "input token count",
] as const;

const OVERFLOW_ERROR_CODES = new Set(["context_length_exceeded"]);

function matchesOverflowText(text: string): boolean {
  const lower = text.toLowerCase();
  return OVERFLOW_MESSAGE_PATTERNS.some((p) => lower.includes(p));
}

interface ProviderErrorBody {
  readonly code?: unknown;
  readonly type?: unknown;
  readonly message?: unknown;
}

function parseResponseBody(body: string | undefined): unknown {
  if (body === undefined) return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function providerErrorBody(err: APICallError): ProviderErrorBody | undefined {
  const parsed = (err.data ?? parseResponseBody(err.responseBody)) as
    | { error?: unknown }
    | null
    | undefined;
  const body = parsed?.error;
  return typeof body === "object" && body !== null ? body : undefined;
}

function apiCallOverflowSignal(err: APICallError): boolean {
  if (err.statusCode !== 400) return false;
  const body = providerErrorBody(err);
  if (typeof body?.code === "string" && OVERFLOW_ERROR_CODES.has(body.code)) return true;
  if (typeof body?.message === "string" && matchesOverflowText(body.message)) return true;
  return typeof err.responseBody === "string" && matchesOverflowText(err.responseBody);
}

export function isContextOverflowError(err: unknown): boolean {
  if (err instanceof Error && err.name === "ContextOverflowError") return true;
  if (APICallError.isInstance(err) && apiCallOverflowSignal(err)) return true;
  if (!(err instanceof Error)) return false;
  return matchesOverflowText(err.message);
}

export function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("deadline exceeded") ||
    err.name === "TimeoutError" ||
    ("code" in err && (err as { code: string }).code === "ETIMEDOUT")
  );
}

export function isRateLimitError(err: unknown): boolean {
  if (APICallError.isInstance(err)) {
    return err.statusCode === 429;
  }
  if (!(err instanceof Error)) return streamErrorStatus(err) === 429;
  const msg = err.message.toLowerCase();
  return msg.includes("rate limit") || msg.includes("too many requests");
}

export type FailureReason =
  | "overflow"
  | "timeout"
  | "rate_limit"
  | "server_error"
  | "network"
  | "auth"
  | "reauth"
  | "payment_required"
  | "free_data_policy"
  | "model_unavailable"
  | "invalid_request"
  | "unknown";

const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

interface ProviderRefusal {
  readonly status: number;
  readonly code?: unknown;
  readonly type?: unknown;
  readonly message?: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function httpErrorStatus(code: unknown): number | undefined {
  const status = typeof code === "string" && code.trim() !== "" ? Number(code) : code;
  return typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599
    ? status
    : undefined;
}

const STATUSES_TRUSTED_IN_A_SUCCESS_BODY: ReadonlySet<number> = new Set([401, 402, 403, 404, 429]);

function statusInSuccessBody(code: unknown): number {
  const status = httpErrorStatus(code);
  return status !== undefined && STATUSES_TRUSTED_IN_A_SUCCESS_BODY.has(status) ? status : 400;
}

function refusalText(body: Record<string, unknown> | undefined): string | undefined {
  const text = body?.message ?? body?.msg;
  return typeof text === "string" ? text : undefined;
}

function providerRefusal(err: unknown): ProviderRefusal | undefined {
  if (APICallError.isInstance(err)) {
    if (err.statusCode === undefined) return undefined;
    const outer = asRecord(err.data ?? parseResponseBody(err.responseBody));
    const body = asRecord(outer?.error) ?? outer;
    const sentAsSuccess = err.statusCode >= 200 && err.statusCode <= 299;
    return {
      status: sentAsSuccess ? statusInSuccessBody(body?.code) : err.statusCode,
      code: body?.code,
      type: body?.type,
      message: refusalText(body),
    };
  }
  if (err instanceof Error) return undefined;
  const part = asRecord(err);
  const body = asRecord(part?.error) ?? part;
  const status = httpErrorStatus(body?.code);
  return body === undefined || status === undefined
    ? undefined
    : { status, code: body.code, type: body.type, message: refusalText(body) };
}

function refusalSays(refusal: ProviderRefusal | undefined, phrases: readonly string[]): boolean {
  const text = refusal?.message?.toLowerCase();
  return text !== undefined && phrases.some((phrase) => text.includes(phrase));
}

export function isServerError(err: unknown): boolean {
  if (APICallError.isInstance(err)) {
    const statusCode = err.statusCode ?? -1;
    return statusCode >= 500 && statusCode <= 599;
  }
  const status = providerRefusal(err)?.status ?? -1;
  if (status >= 500 && status <= 599) return true;
  return err instanceof Error && err.name === "ServerError";
}

interface Caused {
  code?: unknown;
  cause?: unknown;
}

export function isNetworkError(err: unknown): boolean {
  if (err instanceof Error && err.name === "NetworkError") return true;
  let n = err as Caused | null | undefined;
  const seen = new Set<unknown>();
  for (let d = 0; d < 5 && n != null && !seen.has(n); d++, n = n.cause as Caused | null) {
    seen.add(n);
    if (typeof n.code === "string" && NETWORK_ERROR_CODES.has(n.code)) return true;
  }
  return false;
}

const REJECTED_KEY_CODES: ReadonlySet<unknown> = new Set([
  "invalid_api_key",
  "authentication_error",
  "API_KEY_INVALID",
]);
const REJECTED_KEY_PHRASES = [
  "api key not valid",
  "invalid api key",
  "incorrect api key",
  "invalid_api_key",
  "no auth credentials",
] as const;

export function isAuthError(err: unknown): boolean {
  if (isProviderAuthFailure(err)) return true;
  const refusal = providerRefusal(err);
  if (refusal === undefined) return false;
  if (refusal.status === 401 || refusal.status === 403) return true;
  return (
    refusal.status === 400 &&
    (REJECTED_KEY_CODES.has(refusal.code) ||
      REJECTED_KEY_CODES.has(refusal.type) ||
      refusalSays(refusal, REJECTED_KEY_PHRASES))
  );
}

const PAYMENT_REQUIRED_STREAM_CODES: ReadonlySet<unknown> = new Set([402, "402"]);
const NOT_FOUND_STREAM_CODES: ReadonlySet<unknown> = new Set([404, "404"]);
const DATA_POLICY_PHRASES = ["data policy", "settings/privacy", "privacy settings"] as const;

function streamErrorPart(err: unknown): { code?: unknown; message?: unknown } | undefined {
  return typeof err === "object" && err !== null && !(err instanceof Error) ? err : undefined;
}

function streamErrorStatus(err: unknown): number | undefined {
  return APICallError.isInstance(err) || err instanceof Error
    ? undefined
    : providerRefusal(err)?.status;
}

function mentionsAnyDataPolicy(text: unknown): boolean {
  return typeof text === "string" && text.toLowerCase().includes("data policy");
}

function mentionsDataPolicy(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const lower = text.toLowerCase();
  return (
    lower.includes("free model") && DATA_POLICY_PHRASES.some((phrase) => lower.includes(phrase))
  );
}

const OPENAI_BILLING_LIMIT_CODES: ReadonlySet<unknown> = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
]);

function isOpenAiBillingLimit(err: APICallError): boolean {
  if (err.statusCode !== 429) return false;
  const body = providerErrorBody(err);
  return body?.type === "insufficient_quota" || OPENAI_BILLING_LIMIT_CODES.has(body?.code);
}

function isAnthropicCreditBalanceError(err: APICallError): boolean {
  if (err.statusCode !== 400) return false;
  const message = providerErrorBody(err)?.message;
  return typeof message === "string" && message.toLowerCase().includes("credit balance is too low");
}

const NO_BALANCE_PHRASES = [
  "insufficient balance",
  "insufficient credit",
  "insufficient funds",
  "credit balance is too low",
] as const;

function saysNoBalance(err: unknown): boolean {
  const refusal = providerRefusal(err);
  return (
    refusal !== undefined &&
    (refusal.status === 402 || (refusal.status !== 429 && refusalSays(refusal, NO_BALANCE_PHRASES)))
  );
}

export function isPaymentRequiredError(err: unknown, provider?: LlmProvider): boolean {
  if (APICallError.isInstance(err)) {
    return (
      err.statusCode === 402 ||
      ((provider === undefined || provider === "openai") && isOpenAiBillingLimit(err)) ||
      isAnthropicCreditBalanceError(err) ||
      saysNoBalance(err)
    );
  }
  return PAYMENT_REQUIRED_STREAM_CODES.has(streamErrorPart(err)?.code) || saysNoBalance(err);
}

export function isFreeDataPolicyError(err: unknown, provider?: LlmProvider): boolean {
  if (provider !== undefined && provider !== "openrouter") return false;
  if (APICallError.isInstance(err)) {
    return (
      err.statusCode === 404 &&
      [providerErrorBody(err)?.message, err.responseBody, err.message].some(mentionsDataPolicy)
    );
  }
  const part = streamErrorPart(err);
  return NOT_FOUND_STREAM_CODES.has(part?.code) && mentionsDataPolicy(part?.message);
}

const UNKNOWN_MODEL_PHRASES = [
  "not a valid model",
  "model not exist",
  "model does not exist",
  "model not found",
  "unknown model",
  "no endpoints found",
] as const;

function saysUnknownModel(err: unknown): boolean {
  const refusal = providerRefusal(err);
  if (refusal === undefined || mentionsAnyDataPolicy(refusal.message)) return false;
  if (refusal.status === 400) return refusalSays(refusal, UNKNOWN_MODEL_PHRASES);
  return (
    refusal.status === 404 && !APICallError.isInstance(err) && namesMissingModel(refusal.message)
  );
}

export function isModelUnavailableError(err: unknown, provider?: LlmProvider): boolean {
  if (saysUnknownModel(err)) return true;
  if (!APICallError.isInstance(err)) return false;
  const body = providerErrorBody(err);
  if (body?.code === "model_not_found" || body?.type === "model_not_found") return true;
  if (provider === "anthropic" && body?.type === "not_found_error") return true;
  return (
    err.statusCode === 404 &&
    namesMissingModel(body?.message) &&
    ![body?.message, err.responseBody, err.message].some(mentionsAnyDataPolicy)
  );
}

function namesMissingModel(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const lower = text.toLowerCase();
  return lower.includes("model") || lower.includes("no endpoints found");
}

const ANSWERED_ELSEWHERE: ReadonlySet<number> = new Set([401, 402, 403, 408, 429]);

export function isInvalidRequestError(err: unknown): boolean {
  const status = providerRefusal(err)?.status;
  return status !== undefined && status <= 499 && !ANSWERED_ELSEWHERE.has(status);
}

export function classifyFailure(err: unknown, provider?: LlmProvider): FailureReason {
  const freeCoachFailure =
    provider === "enduragent-free" ? classifyFreeCoachFailure(err) : undefined;
  if (freeCoachFailure !== undefined) return freeCoachFailure;
  const refreshFailureReason = readRefreshFailureReason(err);
  if (refreshFailureReason !== null) return refreshFailureReason;
  if (isPaymentRequiredError(err, provider)) return "payment_required";
  if (isFreeDataPolicyError(err, provider)) return "free_data_policy";
  if (isModelUnavailableError(err, provider)) return "model_unavailable";
  if (isContextOverflowError(err)) return "overflow";
  if (isTimeoutError(err)) return "timeout";
  if (isRateLimitError(err)) return "rate_limit";
  if (isServerError(err)) return "server_error";
  if (isNetworkError(err)) return "network";
  if (isAuthError(err)) return "auth";
  if (isInvalidRequestError(err)) return "invalid_request";
  return "unknown";
}

export function extractRetryAfterMs(err: unknown): number | null {
  if (!APICallError.isInstance(err)) return null;
  const headers = err.responseHeaders;
  if (!headers) return null;

  const msHeader = headers["retry-after-ms"];
  if (msHeader) {
    const ms = parseInt(msHeader, 10);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }

  const retryAfter = headers["retry-after"];
  if (retryAfter) {
    const secs = parseInt(retryAfter, 10);
    if (Number.isFinite(secs) && secs > 0) return secs * 1000;
  }

  return null;
}

export function formatRateLimitWaitMs(ms: number | null): string {
  if (!ms) return "about a minute";
  const secs = Math.ceil(ms / 1000);
  if (secs < 60) return `~${secs} seconds`;
  return `~${Math.ceil(secs / 60)} minute${Math.ceil(secs / 60) > 1 ? "s" : ""}`;
}

export function formatRateLimitWait(err: unknown): string {
  return formatRateLimitWaitMs(extractRetryAfterMs(err));
}
