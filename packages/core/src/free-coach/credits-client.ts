import {
  FREE_COACH_CREDITS_ERROR_STATUS,
  FreeCoachCatalogAnswerSchema,
  FreeCoachCreditsErrorSchema,
  FreeCoachEraseAnswerSchema,
  FreeCoachGrantAnswerSchema,
  isLoopbackCreditsOrigin,
  type FreeCoachCatalogAnswer,
  type FreeCoachCreditsErrorCode,
  type FreeCoachEraseAnswer,
  type FreeCoachGrantAnswer,
} from "@enduragent/coach-contract";
import type { z } from "zod";
import { positiveTimeout, timeoutSignal } from "../auth/loopback-sign-in.js";
import { FREE_COACH_CREDITS_ORIGIN } from "./build-settings.js";

const REQUEST_TIMEOUT_MS = 10_000;
const CODE_PATTERN = /^[\x21-\x7e]{1,2048}$/u;
const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/u;
const KEY_PATTERN = /^[\x21-\x7e]{1,512}$/u;
const REDIRECT_PATTERN = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/[A-Za-z0-9._~/-]+$/u;

export type FreeCoachCreditsFailure =
  | { readonly kind: "error"; readonly code: FreeCoachCreditsErrorCode }
  | { readonly kind: "unreachable" }
  | { readonly kind: "malformed" }
  | { readonly kind: "canceled" }
  | { readonly kind: "invalid-input" };

export type FreeCoachCreditsResult<Answer> =
  | { readonly ok: true; readonly answer: Answer }
  | { readonly ok: false; readonly failure: FreeCoachCreditsFailure };

export interface FreeCoachGoogleCode {
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
}

export type FreeCoachEraseInput = { readonly key: string } | FreeCoachGoogleCode;

export interface FreeCoachCreditsClient {
  readCatalog(signal?: AbortSignal): Promise<FreeCoachCreditsResult<FreeCoachCatalogAnswer>>;
  grant(
    input: FreeCoachGoogleCode,
    signal?: AbortSignal,
  ): Promise<FreeCoachCreditsResult<FreeCoachGrantAnswer>>;
  erase(
    input: FreeCoachEraseInput,
    signal?: AbortSignal,
  ): Promise<FreeCoachCreditsResult<FreeCoachEraseAnswer>>;
}

export interface FreeCoachCreditsClientOptions {
  readonly origin?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

function failed(kind: Exclude<FreeCoachCreditsFailure["kind"], "error">) {
  return { ok: false, failure: { kind } } as const;
}

function redirectAllowed(value: string): boolean {
  const port = REDIRECT_PATTERN.exec(value)?.[1];
  return port !== undefined && Number(port) <= 65_535;
}

function googleCode(input: FreeCoachGoogleCode): FreeCoachGoogleCode | null {
  const { code, codeVerifier, redirectUri } = input;
  return CODE_PATTERN.test(code) &&
    VERIFIER_PATTERN.test(codeVerifier) &&
    redirectAllowed(redirectUri)
    ? { code, codeVerifier, redirectUri }
    : null;
}

function eraseBody(
  input: FreeCoachEraseInput,
): { readonly key: string } | FreeCoachGoogleCode | null {
  if ("key" in input) return KEY_PATTERN.test(input.key) ? { key: input.key } : null;
  return googleCode(input);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function errorFailure(status: number, body: unknown): FreeCoachCreditsFailure {
  const error = FreeCoachCreditsErrorSchema.safeParse(body);
  if (error.success && FREE_COACH_CREDITS_ERROR_STATUS[error.data.error] === status) {
    return { kind: "error", code: error.data.error };
  }
  return { kind: status >= 500 ? "unreachable" : "malformed" };
}

export function createFreeCoachCreditsClient(
  options: FreeCoachCreditsClientOptions = {},
): FreeCoachCreditsClient {
  const origin = options.origin ?? FREE_COACH_CREDITS_ORIGIN;
  if (origin !== FREE_COACH_CREDITS_ORIGIN && !isLoopbackCreditsOrigin(origin)) {
    throw new TypeError("Free Coach Credits origin must be the Credits service or loopback");
  }
  const timeoutMs = positiveTimeout(options.timeoutMs, REQUEST_TIMEOUT_MS);

  const call = async <Answer>(
    route: string,
    body: object | undefined,
    schema: z.ZodType<Answer>,
    signal: AbortSignal | undefined,
  ): Promise<FreeCoachCreditsResult<Answer>> => {
    const doFetch = options.fetch ?? globalThis.fetch;
    let response: Response;
    try {
      response = await doFetch(`${origin}${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers:
          body === undefined
            ? { accept: "application/json" }
            : { accept: "application/json", "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        signal: timeoutSignal(timeoutMs, signal),
      });
    } catch {
      return failed(signal?.aborted === true ? "canceled" : "unreachable");
    }
    const answer = await readJson(response);
    if (response.status !== 200)
      return { ok: false, failure: errorFailure(response.status, answer) };
    const parsed = schema.safeParse(answer);
    return parsed.success ? { ok: true, answer: parsed.data } : failed("malformed");
  };

  return {
    readCatalog: (signal) =>
      call("/desktop/catalog", undefined, FreeCoachCatalogAnswerSchema, signal),
    grant: async (input, signal) => {
      const body = googleCode(input);
      if (body === null) return failed("invalid-input");
      return call("/desktop/google-grant", body, FreeCoachGrantAnswerSchema, signal);
    },
    erase: async (input, signal) => {
      const body = eraseBody(input);
      if (body === null) return failed("invalid-input");
      return call("/desktop/erase", body, FreeCoachEraseAnswerSchema, signal);
    },
  };
}
