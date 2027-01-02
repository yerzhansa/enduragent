import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyFailure } from "../../core/src/agent/token-utils.js";
import { createConnectionCheck, createReplyCheck } from "../src/connection-check.js";
import type { EngineHostPorts } from "../src/host-ports.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import {
  OPENROUTER_TEST_BASE_URL,
  openRouterTestConfig,
  type SentRequest,
} from "./helpers/openrouter-wire.js";

const MODEL = "vendor/coach-model";

function answered(content = "OK"): Response {
  return Response.json({
    id: "check",
    model: MODEL,
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
  });
}

function refused(status: number, error: Record<string, unknown>): Response {
  return Response.json({ error }, { status });
}

function check(answer: (signal?: AbortSignal) => Response | Promise<Response>) {
  const requests: SentRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(url),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return answer(init?.signal ?? undefined);
    }),
  );
  const ports = {
    ...llmTestPorts(),
    classifyFailure,
    config: openRouterTestConfig(MODEL),
  } as unknown as EngineHostPorts;
  return { run: createConnectionCheck(ports), reply: createReplyCheck(ports), requests };
}

afterEach(() => vi.unstubAllGlobals());

describe("the connection check", () => {
  it("sends one tiny request to the chosen model, with nothing about the athlete", async () => {
    const { run, requests } = check(() => answered());
    await expect(run()).resolves.toBe("works");
    expect(requests).toHaveLength(1);
    const [{ url, body }] = requests;
    expect(url).toBe(`${OPENROUTER_TEST_BASE_URL}/chat/completions`);
    expect(body.model).toBe(MODEL);
    expect(body.messages).toEqual([{ role: "user", content: "Reply with OK." }]);
    expect(body.tools).toBeUndefined();
    expect(body.max_tokens).toBeLessThanOrEqual(16);
  });

  it.each([
    [401, { code: 401, message: "No auth credentials found" }, "auth"],
    [402, { code: 402, message: "Insufficient credits" }, "payment_required"],
    [400, { code: 400, message: `${MODEL} is not a valid model ID` }, "model_unavailable"],
    [404, { code: 404, message: "Not Found" }, "invalid_request"],
    [503, { code: 503, message: "Overloaded" }, "server_error"],
  ] as const)("reads a %i as its failure class", async (status, error, reason) => {
    const { run, requests } = check(() => refused(status, error));
    await expect(run()).resolves.toBe(reason);
    expect(requests).toHaveLength(1);
  });

  it("reads an address that answers HTTP 200 with an error body as a refused request", async () => {
    const { run } = check(() => Response.json({ code: 500, msg: "404 NOT_FOUND", success: false }));
    await expect(run()).resolves.toBe("invalid_request");
  });

  it("reads an address that cannot be found as a network failure", async () => {
    const { run } = check(() => {
      const cause = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
      throw new TypeError("fetch failed", { cause });
    });
    await expect(run()).resolves.toBe("network");
  });

  it("stops with the caller's signal instead of reporting a result", async () => {
    const stop = new AbortController();
    const { run } = check(
      (signal) =>
        new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason as Error));
          stop.abort(new Error("access changed"));
        }),
    );
    await expect(run(stop.signal)).rejects.toThrow();
  });
});

describe("the reply check", () => {
  it("sends one question with no tools and returns the answer text", async () => {
    const { reply, requests } = check(() => answered("the scripted word"));
    await expect(reply("Say the word.")).resolves.toBe("the scripted word");
    expect(requests).toHaveLength(1);
    const [{ url, body }] = requests;
    expect(url).toBe(`${OPENROUTER_TEST_BASE_URL}/chat/completions`);
    expect(body.messages).toEqual([{ role: "user", content: "Say the word." }]);
    expect(body.tools).toBeUndefined();
  });

  it("passes a refused request to the caller", async () => {
    const { reply } = check(() => refused(503, { code: 503, message: "Overloaded" }));
    await expect(reply("Say the word.")).rejects.toThrow();
  });
});
