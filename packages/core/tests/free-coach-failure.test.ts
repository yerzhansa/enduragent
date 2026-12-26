import { APICallError } from "@ai-sdk/provider";
import { describe, expect, it } from "vitest";
import { classifyFailure } from "../src/agent/token-utils.js";
import { LLM_PROVIDERS, type LlmProvider } from "../src/runtime-config.js";

const FREE_COACH = "enduragent-free";
const KEY_LIMIT = "openrouter_key_limit";

function apiError(statusCode: number, body?: unknown): APICallError {
  return new APICallError({
    message: `status ${statusCode}`,
    url: "https://openrouter.example.com/api/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    ...(body === undefined ? {} : { responseBody: JSON.stringify(body) }),
    isRetryable: false,
  });
}

const keyLimitInMetadata = apiError(403, {
  error: { code: 403, message: "Key limit exceeded", metadata: { limit_source: KEY_LIMIT } },
});
const keyLimitInError = apiError(403, {
  error: { code: 403, message: "Key limit exceeded", limit_source: KEY_LIMIT },
});
const blocked = apiError(403, {
  error: { code: 403, message: "This request was blocked." },
});
const missingModel = apiError(404, {
  error: { code: 404, message: "Model vendor/retired-model is not a valid model ID" },
});
const noEndpoints = apiError(404, {
  error: { code: 404, message: "No endpoints found for vendor/retired-model." },
});
const dataPolicy = apiError(404, {
  error: {
    code: 404,
    message:
      "No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy",
  },
});

describe("Free Coach failures from OpenRouter", () => {
  it("reads a 401 as a refused key", () => {
    expect(classifyFailure(apiError(401), FREE_COACH)).toBe("auth");
  });

  it("reads a 402 as payment required", () => {
    expect(classifyFailure(apiError(402), FREE_COACH)).toBe("payment_required");
  });

  it("reads a key-limit 403 as payment required, in both body shapes", () => {
    expect(classifyFailure(keyLimitInMetadata, FREE_COACH)).toBe("payment_required");
    expect(classifyFailure(keyLimitInError, FREE_COACH)).toBe("payment_required");
  });

  it("reads a key-limit 403 from a stream error part as payment required", () => {
    const part = {
      code: 403,
      message: "Key limit exceeded",
      metadata: { limit_source: KEY_LIMIT },
    };
    expect(classifyFailure(part, FREE_COACH)).toBe("payment_required");
  });

  it("reads any other 403, also one with no body, as a model failure", () => {
    expect(classifyFailure(blocked, FREE_COACH)).toBe("model_unavailable");
    expect(classifyFailure(apiError(403), FREE_COACH)).toBe("model_unavailable");
  });

  it("reads a missing model, no endpoints and the data policy 404 as a model failure", () => {
    expect(classifyFailure(missingModel, FREE_COACH)).toBe("model_unavailable");
    expect(classifyFailure(noEndpoints, FREE_COACH)).toBe("model_unavailable");
    expect(classifyFailure(dataPolicy, FREE_COACH)).toBe("model_unavailable");
  });

  it("leaves every other failure to the usual rules", () => {
    expect(classifyFailure(apiError(429), FREE_COACH)).toBe("rate_limit");
    expect(classifyFailure(apiError(503), FREE_COACH)).toBe("server_error");
    expect(classifyFailure(apiError(400), FREE_COACH)).toBe("invalid_request");
    expect(classifyFailure(apiError(404, { error: { message: "Not here" } }), FREE_COACH)).toBe(
      "invalid_request",
    );
  });
});

describe("every other provider reads these failures as before", () => {
  const others = LLM_PROVIDERS.filter(
    (provider): provider is LlmProvider => provider !== FREE_COACH,
  );

  it("keeps OpenRouter's 401 and every 403 as auth, and its free data-policy 404", () => {
    expect(classifyFailure(apiError(401), "openrouter")).toBe("auth");
    expect(classifyFailure(keyLimitInMetadata, "openrouter")).toBe("auth");
    expect(classifyFailure(keyLimitInError, "openrouter")).toBe("auth");
    expect(classifyFailure(blocked, "openrouter")).toBe("auth");
    expect(classifyFailure(dataPolicy, "openrouter")).toBe("free_data_policy");
    expect(classifyFailure(apiError(402), "openrouter")).toBe("payment_required");
  });

  it("gives each other provider the same answer as with no provider named", () => {
    const errors = [
      apiError(401),
      apiError(402),
      keyLimitInMetadata,
      keyLimitInError,
      blocked,
      missingModel,
      noEndpoints,
      apiError(429),
      apiError(503),
    ];
    for (const provider of others) {
      for (const error of errors) {
        if (provider === "anthropic" || provider === "openai") continue;
        expect(classifyFailure(error, provider), provider).toBe(classifyFailure(error));
      }
      expect(classifyFailure(blocked, provider), provider).toBe("auth");
      expect(classifyFailure(apiError(401), provider), provider).toBe("auth");
    }
  });
});
