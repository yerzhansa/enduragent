import { APICallError } from "@ai-sdk/provider";
import { describe, expect, it } from "vitest";
import { classifyFailure } from "../src/agent/token-utils.js";

function refusal(statusCode: number, body?: unknown, rawBody?: string): APICallError {
  return new APICallError({
    message: "provider refused",
    url: "https://provider.invalid/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    responseBody: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
    data: body,
  });
}

function connectFailure(code: string): Error {
  return new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
}

describe("a failure Retry cannot fix says what is wrong", () => {
  it("a key the provider rejects with a 400 is a key problem", () => {
    const google = {
      error: {
        code: 400,
        message: "API key not valid. Please pass a valid API key.",
        status: "INVALID_ARGUMENT",
      },
    };
    expect(classifyFailure(refusal(400, google), "google")).toBe("auth");
    const named = { error: { code: "invalid_api_key", message: "Incorrect API key provided." } };
    expect(classifyFailure(refusal(400, named), "deepseek")).toBe("auth");
  });

  it("a model the provider does not know is a model problem, also on a 400", () => {
    const openRouter = { error: { code: 400, message: "acme/none is not a valid model ID" } };
    expect(classifyFailure(refusal(400, openRouter), "openrouter")).toBe("model_unavailable");
    const kimi = { error: { type: "invalid_request_error", message: "Model Not Exist" } };
    expect(classifyFailure(refusal(400, kimi), "kimi")).toBe("model_unavailable");
    const zai = { error: { code: "1211", message: "Unknown Model, please check the model code." } };
    expect(classifyFailure(refusal(400, zai), "zai")).toBe("model_unavailable");
  });

  it("an account with no balance is a credit problem for every provider", () => {
    const balance = { error: { message: "Insufficient Balance" } };
    expect(classifyFailure(refusal(400, balance), "deepseek")).toBe("payment_required");
    expect(classifyFailure(refusal(403, balance), "kimi")).toBe("payment_required");
  });

  it("an address that cannot be reached is a network problem", () => {
    for (const code of ["ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]) {
      expect(classifyFailure(connectFailure(code), "zai")).toBe("network");
    }
  });

  it("a request the provider refuses is a refused request, not an unknown failure", () => {
    expect(classifyFailure(refusal(400, { error: { message: "Bad request" } }))).toBe(
      "invalid_request",
    );
    expect(classifyFailure(refusal(404))).toBe("invalid_request");
    expect(classifyFailure(refusal(404, undefined, "<html>Not Found</html>"))).toBe(
      "invalid_request",
    );
    expect(classifyFailure(refusal(422, { error: { message: "Unprocessable" } }))).toBe(
      "invalid_request",
    );
  });

  it("an error body sent with HTTP 200 is read like any other refusal", () => {
    const wrongAddress = { code: 500, msg: "404 NOT_FOUND", success: false };
    expect(classifyFailure(refusal(200, wrongAddress), "zai")).toBe("invalid_request");
    const bare = { code: 401, message: "No auth credentials found" };
    expect(classifyFailure(refusal(200, bare), "openrouter")).toBe("auth");
    const nested = { error: { code: 402, message: "Insufficient credits" } };
    expect(classifyFailure(refusal(200, nested), "openrouter")).toBe("payment_required");
  });

  it("an error sent inside the reply stream is read by its code", () => {
    expect(classifyFailure({ code: 401, message: "User not found." }, "openrouter")).toBe("auth");
    expect(classifyFailure({ code: 429, message: "Rate limited" }, "openrouter")).toBe(
      "rate_limit",
    );
    expect(classifyFailure({ code: 502, message: "Upstream error" }, "openrouter")).toBe(
      "server_error",
    );
    expect(
      classifyFailure({ code: 404, message: "No endpoints found for acme/none." }, "openrouter"),
    ).toBe("model_unavailable");
    expect(classifyFailure({ code: 400, message: "Bad request" }, "kimi")).toBe("invalid_request");
  });

  it("keeps a failure nobody explained unknown", () => {
    expect(classifyFailure(new Error("socket hang up"))).toBe("unknown");
    expect(classifyFailure("Something broke", "deepseek")).toBe("unknown");
    expect(classifyFailure({ message: "no code" }, "openrouter")).toBe("unknown");
  });
});
