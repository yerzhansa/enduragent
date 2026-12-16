import { APICallError } from "@ai-sdk/provider";
import type { FailureReason } from "./token-utils.js";

const KEY_LIMIT_SOURCE = "openrouter_key_limit";
const MODEL_FAILURE_PHRASES = ["model", "no endpoints found", "data policy"] as const;

interface ErrorBody {
  readonly code?: unknown;
  readonly type?: unknown;
  readonly message?: unknown;
  readonly limit_source?: unknown;
  readonly metadata?: { readonly limit_source?: unknown } | null;
}

function parsed(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function asBody(value: unknown): ErrorBody | undefined {
  return typeof value === "object" && value !== null ? (value as ErrorBody) : undefined;
}

function failureOf(err: unknown): { readonly status: number; readonly body?: ErrorBody } | null {
  if (APICallError.isInstance(err)) {
    if (err.statusCode === undefined) return null;
    const outer = asBody(err.data ?? parsed(err.responseBody)) as { error?: unknown } | undefined;
    return { status: err.statusCode, body: asBody(outer?.error) };
  }
  if (err instanceof Error) return null;
  const part = asBody(err);
  const status = Number(part?.code);
  return part === undefined || !Number.isInteger(status) ? null : { status, body: part };
}

function isKeyLimit(body: ErrorBody | undefined): boolean {
  return (
    body?.limit_source === KEY_LIMIT_SOURCE || body?.metadata?.limit_source === KEY_LIMIT_SOURCE
  );
}

function namesModelFailure(body: ErrorBody | undefined): boolean {
  if (body?.code === "model_not_found" || body?.type === "model_not_found") return true;
  if (typeof body?.message !== "string") return false;
  const message = body.message.toLowerCase();
  return MODEL_FAILURE_PHRASES.some((phrase) => message.includes(phrase));
}

export function classifyFreeCoachFailure(err: unknown): FailureReason | undefined {
  const failure = failureOf(err);
  switch (failure?.status) {
    case 401:
      return "auth";
    case 402:
      return "payment_required";
    case 403:
      return isKeyLimit(failure.body) ? "payment_required" : "model_unavailable";
    case 404:
      return namesModelFailure(failure.body) ? "model_unavailable" : undefined;
    default:
      return undefined;
  }
}
