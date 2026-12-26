import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, it, expect } from "vitest";
import { APICallError } from "@ai-sdk/provider";
import type { ApiError } from "intervals-icu-api";
import { classifyAgentError as classifyAgentErrorMessage } from "../src/agent/error-classify.js";
import { classifyFailure, formatRateLimitWait } from "../src/agent/token-utils.js";
import { OPENROUTER_PRIVACY_SETTINGS_URL } from "../src/index.js";

const book = await createPhrasebook({ tag: "en", locale: "en-GB" });

function classifyAgentError(error: unknown) {
  const result = classifyAgentErrorMessage(error, book.format);
  return { ...result, athleteMessage: book.say(result.athleteMessage) };
}

function apiError(statusCode: number): APICallError {
  return new APICallError({
    message: "api error",
    url: "https://example.test",
    requestBodyValues: {},
    statusCode,
  });
}

describe("classifyAgentError", () => {
  it("gives structurally tagged reauthentication an actionable sign-in path", () => {
    const result = classifyAgentError(
      Object.assign(new Error("rate limit"), {
        refreshFailureReason: "reauth",
        kind: "RateLimit",
        retryAfterMs: 3_000,
      }),
    );

    expect(result).toEqual({
      kind: "provider-auth",
      athleteMessage: "Your ChatGPT sign-in is no longer valid. Sign in again to continue.",
    });
  });

  it("keeps a structurally tagged refresh rate limit in the rate-limit lane", () => {
    const result = classifyAgentError({
      refreshFailureReason: "rate_limit",
      retryAfterMs: 3_000,
    });

    expect(result).toEqual({
      kind: "rate_limit",
      athleteMessage: "Rate limited — please try again in ~3 seconds.",
    });
  });

  it("classifies 401/403 as provider-auth with provider-neutral copy", () => {
    for (const status of [401, 403]) {
      const result = classifyAgentError(apiError(status));
      expect(result.kind).toBe("provider-auth");
      expect(result.athleteMessage).toBe(
        "The model provider rejected the API key — check your provider credentials.",
      );
      expect(result.athleteMessage).not.toContain("Anthropic");
    }
  });

  it("classifies 5xx as provider-down", () => {
    for (const status of [500, 501, 502, 503, 504, 529, 599]) {
      const result = classifyAgentError(apiError(status));
      expect(result.kind).toBe("provider-down");
      expect(result.athleteMessage).toBe(
        "The model provider is having trouble — try again in a few minutes.",
      );
    }
  });

  it("classifies a network error (ECONNRESET via cause chain) as provider-down", () => {
    const e = new TypeError("fetch failed");
    (e as Error & { cause?: unknown }).cause = { code: "ECONNRESET" };
    expect(classifyAgentError(e).kind).toBe("provider-down");
  });

  it("classifies a TimeoutError as provider-down", () => {
    const e = new Error("boom");
    e.name = "TimeoutError";
    expect(classifyAgentError(e).kind).toBe("provider-down");
  });

  it("classifies 429 as rate_limit with the formatRateLimitWait copy", () => {
    const err = apiError(429);
    const result = classifyAgentError(err);
    expect(result.kind).toBe("rate_limit");
    expect(result.athleteMessage).toContain(formatRateLimitWait(err));
    expect(result.athleteMessage).toBe("Rate limited — please try again in about a minute.");
  });

  it("classifies intervals Unauthorized/Forbidden as intervals with the credentials copy, NotFound as intervals transient", () => {
    const unauthorized: ApiError = { kind: "Unauthorized", status: 401, body: {} };
    const forbidden: ApiError = { kind: "Forbidden", status: 403, body: {} };
    for (const err of [unauthorized, forbidden]) {
      const result = classifyAgentError(err);
      expect(result.kind).toBe("intervals");
      expect(result.athleteMessage).toBe(
        "intervals.icu rejected the request — check your intervals.icu connection or API key.",
      );
    }

    const notFound: ApiError = { kind: "NotFound", status: 404, body: {} };
    const notFoundResult = classifyAgentError(notFound);
    expect(notFoundResult.kind).toBe("intervals");
    expect(notFoundResult.athleteMessage).toBe(
      "Couldn't reach intervals.icu right now — try again shortly.",
    );
  });

  it("routes intervals RateLimit to rate_limit and Timeout/Network to the intervals transient classification", () => {
    const rateLimit: ApiError = { kind: "RateLimit", status: 429, retryAfterMs: 1000, body: {} };
    expect(classifyAgentError(rateLimit).kind).toBe("rate_limit");

    const timeout: ApiError = { kind: "Timeout", message: "slow" };
    const timeoutResult = classifyAgentError(timeout);
    expect(timeoutResult.kind).toBe("intervals");
    expect(timeoutResult.athleteMessage).toBe(
      "Couldn't reach intervals.icu right now — try again shortly.",
    );

    const network: ApiError = { kind: "Network", message: "down" };
    const networkResult = classifyAgentError(network);
    expect(networkResult.kind).toBe("intervals");
    expect(networkResult.athleteMessage).toBe(
      "Couldn't reach intervals.icu right now — try again shortly.",
    );
  });

  it("does NOT classify an unrelated object carrying a string kind as intervals", () => {
    const result = classifyAgentError({ kind: "whatever" });
    expect(result.kind).toBe("unknown");
  });

  it("classifies unknown / overflow / invalid_request as unknown with a single-line apology", () => {
    const cases: unknown[] = [
      new Error("???"),
      new Error("maximum context length exceeded"),
      apiError(400),
    ];
    for (const err of cases) {
      const result = classifyAgentError(err);
      expect(result.kind).toBe("unknown");
      expect(result.athleteMessage).toBe("Sorry, something went wrong. Please try again.");
      expect(result.athleteMessage).not.toContain("\n");
    }
  });

  it("never leaks the raw error message or a stack trace into athleteMessage", () => {
    const err = new Error("SENSITIVE provider payload at /secret/path");
    const result = classifyAgentError(err);
    expect(result.athleteMessage).not.toContain("SENSITIVE");
    expect(result.athleteMessage).not.toContain("/secret/path");
    expect(result.athleteMessage).not.toContain("Error:");
  });
});

it("returns a message descriptor for provider failures", () => {
  expect(classifyAgentErrorMessage(apiError(500)).athleteMessage).toEqual({
    key: "coach.error.providerDown",
  });
});

describe("payment required", () => {
  function openRouter402(message: string): APICallError {
    return new APICallError({
      message,
      url: "https://openrouter.ai/api/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 402,
      responseBody: JSON.stringify({ error: { code: 402, message } }),
      data: { error: { code: 402, message } },
    });
  }

  it("classifies an HTTP 402 as payment_required", () => {
    expect(classifyFailure(apiError(402))).toBe("payment_required");
  });

  it.each([
    "Insufficient credits. Add more using https://openrouter.ai/settings/credits",
    "This request requires more credits, or fewer max_tokens. You requested up to 8192 tokens, but can only afford 120.",
    "Request timed out: rate limit and context window exceeded",
  ])("keeps a 402 payment_required whatever its message says: %s", (message) => {
    expect(classifyFailure(openRouter402(message))).toBe("payment_required");
  });

  it("classifies OpenRouter's mid-stream { code: 402 } error part as payment_required", () => {
    expect(classifyFailure({ code: 402, message: "Insufficient credits" })).toBe(
      "payment_required",
    );
    expect(classifyFailure({ code: "402", message: "Insufficient credits" })).toBe(
      "payment_required",
    );
    expect(classifyFailure({ code: 400, message: "Insufficient credits" })).toBe(
      "payment_required",
    );
    expect(classifyFailure({ code: 400, message: "Bad request" })).toBe("invalid_request");
    expect(classifyFailure(Object.assign(new Error("x"), { code: 402 }))).toBe("unknown");
  });

  it("does not treat other statuses as payment_required", () => {
    expect(classifyFailure(apiError(400))).toBe("invalid_request");
    expect(classifyFailure(apiError(401))).toBe("auth");
    expect(classifyFailure(apiError(429))).toBe("rate_limit");
    expect(classifyFailure(apiError(500))).toBe("server_error");
  });

  it("keeps the generic reply outside the desktop Coach", () => {
    const result = classifyAgentError(openRouter402("Insufficient credits"));
    expect(result).toEqual({
      kind: "unknown",
      athleteMessage: "Sorry, something went wrong. Please try again.",
    });
  });
});

function providerError(input: {
  readonly statusCode: number;
  readonly body?: unknown;
  readonly rawBody?: string;
  readonly message?: string;
}): APICallError {
  return new APICallError({
    message: input.message ?? "provider error",
    url: "https://provider.invalid/v1/chat/completions",
    requestBodyValues: {},
    statusCode: input.statusCode,
    responseBody:
      input.rawBody ?? (input.body === undefined ? undefined : JSON.stringify(input.body)),
    data: input.body,
  });
}

describe("model unavailable", () => {
  it("reads a bare 404, such as a wrong base URL, as a refused request", () => {
    expect(classifyFailure(apiError(404))).toBe("invalid_request");
    expect(classifyFailure(apiError(404), "anthropic")).toBe("invalid_request");
    expect(
      classifyFailure(
        providerError({ statusCode: 404, body: { error: { code: 404, message: "Not Found" } } }),
        "openrouter",
      ),
    ).toBe("invalid_request");
    expect(
      classifyFailure(providerError({ statusCode: 404, rawBody: "<html>Not Found</html>" })),
    ).toBe("invalid_request");
  });

  it("classifies a provider's 404 error body as model_unavailable", () => {
    expect(
      classifyFailure(
        providerError({
          statusCode: 404,
          body: { error: { code: 404, message: "No endpoints found for acme/retired." } },
        }),
        "openrouter",
      ),
    ).toBe("model_unavailable");
  });

  it.each([400, 404])(
    "classifies a %i with the model_not_found code or type, parsed or raw, as model_unavailable",
    (statusCode) => {
      const code = { error: { code: "model_not_found", message: "The model does not exist" } };
      const type = { error: { type: "model_not_found" } };
      expect(classifyFailure(providerError({ statusCode, body: code }))).toBe("model_unavailable");
      expect(classifyFailure(providerError({ statusCode, rawBody: JSON.stringify(code) }))).toBe(
        "model_unavailable",
      );
      expect(classifyFailure(providerError({ statusCode, body: type }))).toBe("model_unavailable");
    },
  );

  it("classifies Anthropic's not_found_error as model_unavailable on the anthropic route only", () => {
    const body = { type: "error", error: { type: "not_found_error", message: "model: retired" } };
    const error = providerError({ statusCode: 404, body });
    expect(classifyFailure(error, "anthropic")).toBe("model_unavailable");
    expect(classifyFailure(providerError({ statusCode: 400, body }), "anthropic")).toBe(
      "model_unavailable",
    );
    expect(classifyFailure(providerError({ statusCode: 400, body }), "openrouter")).toBe(
      "invalid_request",
    );
  });

  it("keeps other 400s as an invalid request or an overflow", () => {
    expect(
      classifyFailure(
        providerError({ statusCode: 400, body: { error: { code: "invalid_value" } } }),
      ),
    ).toBe("invalid_request");
    expect(
      classifyFailure(providerError({ statusCode: 400, rawBody: "<html>Bad Request</html>" })),
    ).toBe("invalid_request");
    expect(
      classifyFailure(
        providerError({ statusCode: 400, body: { error: { code: "context_length_exceeded" } } }),
      ),
    ).toBe("overflow");
  });

  it("keeps the generic reply outside the desktop Coach", () => {
    expect(classifyAgentError(apiError(404))).toEqual({
      kind: "unknown",
      athleteMessage: "Sorry, something went wrong. Please try again.",
    });
  });
});

describe("OpenAI billing limits on a 429", () => {
  const quota = { error: { type: "insufficient_quota", code: "insufficient_quota" } };

  it("classifies OpenAI's no-quota 429 as payment_required", () => {
    expect(classifyFailure(providerError({ statusCode: 429, body: quota }), "openai")).toBe(
      "payment_required",
    );
    expect(
      classifyFailure(providerError({ statusCode: 429, rawBody: JSON.stringify(quota) }), "openai"),
    ).toBe("payment_required");
  });

  it.each([
    "credit_balance_exhausted",
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
  ])("classifies OpenAI's %s 429 as payment_required", (code) => {
    const error = providerError({ statusCode: 429, body: { error: { type: "billing", code } } });
    expect(classifyFailure(error, "openai")).toBe("payment_required");
  });

  it("keeps a plain OpenAI 429 a rate limit", () => {
    const slowDown = { error: { type: "rate_limit_error", code: "slow_down" } };
    expect(classifyFailure(providerError({ statusCode: 429, body: slowDown }), "openai")).toBe(
      "rate_limit",
    );
    expect(classifyFailure(apiError(429), "openai")).toBe("rate_limit");
  });

  it("classifies the no-quota 429 as payment_required when the route is unknown", () => {
    const error = providerError({ statusCode: 429, body: quota });
    expect(classifyFailure(error)).toBe("payment_required");
    expect(classifyAgentError(error).kind).toBe("unknown");
  });

  it("keeps the same 429 a rate limit on every other route", () => {
    const error = providerError({ statusCode: 429, body: quota });
    expect(classifyFailure(error, "deepseek")).toBe("rate_limit");
    expect(classifyFailure(error, "openrouter")).toBe("rate_limit");
  });
});

describe("OpenRouter free data policy", () => {
  const DATA_POLICY =
    "No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy";

  function dataPolicy404(): APICallError {
    return providerError({
      statusCode: 404,
      message: DATA_POLICY,
      body: { error: { code: 404, message: DATA_POLICY } },
    });
  }

  it("classifies the data-policy 404 as free_data_policy before model_unavailable", () => {
    expect(classifyFailure(dataPolicy404(), "openrouter")).toBe("free_data_policy");
    expect(classifyFailure(dataPolicy404())).toBe("free_data_policy");
    expect(
      classifyFailure(
        providerError({
          statusCode: 404,
          rawBody: JSON.stringify({ error: { message: DATA_POLICY } }),
        }),
      ),
    ).toBe("free_data_policy");
  });

  it("classifies OpenRouter's mid-stream { code: 404 } data-policy part as free_data_policy", () => {
    expect(classifyFailure({ code: 404, message: DATA_POLICY })).toBe("free_data_policy");
    expect(classifyFailure({ code: "404", message: DATA_POLICY }, "openrouter")).toBe(
      "free_data_policy",
    );
  });

  it("reads a paid model's data-policy 404 as a refused request", () => {
    for (const policy of ["Paid model training", "Zero data retention"]) {
      const message = `No endpoints found matching your data policy (${policy}). Configure: https://openrouter.ai/settings/privacy`;
      expect(
        classifyFailure(
          providerError({ statusCode: 404, message, body: { error: { code: 404, message } } }),
          "openrouter",
        ),
      ).toBe("invalid_request");
      expect(classifyFailure({ code: 404, message })).toBe("invalid_request");
    }
  });

  it("keeps other providers and other 404s in their own lanes", () => {
    expect(classifyFailure(dataPolicy404(), "anthropic")).toBe("invalid_request");
    expect(classifyFailure({ code: 404, message: "Not Found" })).toBe("invalid_request");
    expect(classifyFailure({ code: 402, message: DATA_POLICY })).toBe("payment_required");
    expect(classifyFailure(Object.assign(new Error(DATA_POLICY), { code: 404 }))).toBe("unknown");
    expect(
      classifyFailure(
        providerError({
          statusCode: 404,
          body: { error: { code: "model_not_found", message: "No such model" } },
        }),
        "openrouter",
      ),
    ).toBe("model_unavailable");
  });

  it("points the core classifier at OpenRouter's privacy settings", () => {
    expect(OPENROUTER_PRIVACY_SETTINGS_URL).toBe("https://openrouter.ai/settings/privacy");
    expect(classifyAgentError(dataPolicy404())).toEqual({
      kind: "openrouter-free-data-policy",
      athleteMessage: "Sorry, something went wrong. Please try again.",
      recoveryUrl: OPENROUTER_PRIVACY_SETTINGS_URL,
    });
  });
});

describe("Board 5b key failure rows", () => {
  const anthropicCredit = {
    type: "error",
    error: {
      type: "invalid_request_error",
      message:
        "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
    },
  };
  const rows: readonly {
    readonly row: string;
    readonly provider: Parameters<typeof classifyFailure>[1];
    readonly error: unknown;
    readonly failure: ReturnType<typeof classifyFailure>;
  }[] = [
    { row: "OpenAI auth 401", provider: "openai", error: apiError(401), failure: "auth" },
    { row: "OpenAI auth 403", provider: "openai", error: apiError(403), failure: "auth" },
    {
      row: "OpenAI billing 402",
      provider: "openai",
      error: apiError(402),
      failure: "payment_required",
    },
    {
      row: "OpenAI billing 429 insufficient_quota",
      provider: "openai",
      error: providerError({
        statusCode: 429,
        body: { error: { type: "insufficient_quota", code: "insufficient_quota" } },
      }),
      failure: "payment_required",
    },
    { row: "Anthropic auth 401", provider: "anthropic", error: apiError(401), failure: "auth" },
    {
      row: "Anthropic billing, credit balance too low",
      provider: "anthropic",
      error: providerError({ statusCode: 400, body: anthropicCredit }),
      failure: "payment_required",
    },
    {
      row: "OpenRouter key billing 402",
      provider: "openrouter",
      error: apiError(402),
      failure: "payment_required",
    },
    {
      row: "any key, model 404",
      provider: "deepseek",
      error: providerError({
        statusCode: 404,
        body: { error: { message: "Model Not Exist", type: "invalid_request_error" } },
      }),
      failure: "model_unavailable",
    },
    { row: "any key, rate 429", provider: "deepseek", error: apiError(429), failure: "rate_limit" },
  ];

  it.each(rows)("classifies $row as $failure", ({ provider, error, failure }) => {
    expect(classifyFailure(error, provider)).toBe(failure);
  });

  it("does not call a quota failure a rate limit outside the desktop Coach", () => {
    const quota = providerError({
      statusCode: 429,
      body: { error: { type: "insufficient_quota", code: "insufficient_quota" } },
    });
    expect(classifyAgentError(quota).kind).not.toBe("rate_limit");
  });
});
