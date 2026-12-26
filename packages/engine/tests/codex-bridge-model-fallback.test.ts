import { beforeEach, describe, expect, it, vi } from "vitest";
import { classifyFailure } from "../../core/src/agent/token-utils.js";

const REFUSED_MODEL = "gpt-5.6-sol";

function tokenFor(accountId: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const payload = { "https://api.openai.com/auth": { chatgpt_account_id: accountId } };
  return `${encode({ alg: "none" })}.${encode(payload)}.signature`;
}

function modelNotOffered(model: string): Error {
  return Object.assign(
    new Error(`The '${model}' model is not supported when using Codex with a ChatGPT account.`),
    { httpStatus: 400, errorCode: "model_not_found" },
  );
}

function reply(text: string) {
  return {
    text,
    toolCalls: [],
    stopReason: "stop" as const,
    usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 },
  };
}

async function loadBridge(opts: {
  complete: ReturnType<typeof vi.fn>;
  offered: ReturnType<typeof vi.fn>;
}) {
  vi.doMock("../src/agent/codex/responses.js", () => ({ codexResponses: opts.complete }));
  vi.doMock("../src/agent/codex/models.js", () => ({ offeredCodexModels: opts.offered }));
  const { codexGenerateText } = await import("../src/agent/codex-bridge.js");
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    logger,
    ask: (accessToken = tokenFor("acct-1"), modelId = REFUSED_MODEL) =>
      codexGenerateText(
        { messages: [{ role: "user", content: "hi" }], modelId, profileName: "openai-codex" },
        { getAccessToken: async () => accessToken, classifyFailure, logger },
      ),
  };
}

function refusingOnly(model: string) {
  return vi.fn(async (params: { modelId: string }) => {
    if (params.modelId === model) throw modelNotOffered(model);
    return reply(`answered by ${params.modelId}`);
  });
}

beforeEach(() => {
  vi.resetModules();
});

describe("codex-bridge when ChatGPT does not offer the chosen model", () => {
  it("answers with the best model the account offers", async () => {
    const complete = refusingOnly(REFUSED_MODEL);
    const offered = vi.fn(async () => ["gpt-6-luna", "gpt-5.6-luna"]);
    const { ask, logger } = await loadBridge({ complete, offered });

    const result = await ask();

    expect(result.text).toBe("answered by gpt-6-luna");
    expect(complete.mock.calls.map(([params]) => params.modelId)).toEqual([
      REFUSED_MODEL,
      "gpt-6-luna",
    ]);
    expect(logger.warn).toHaveBeenCalledWith("codex_model_replaced", undefined, {
      requested: REFUSED_MODEL,
      used: "gpt-6-luna",
    });
  });

  it("goes straight to the replacement on later turns of the same account", async () => {
    const complete = refusingOnly(REFUSED_MODEL);
    const offered = vi.fn(async () => ["gpt-6-luna"]);
    const { ask } = await loadBridge({ complete, offered });

    await ask();
    complete.mockClear();
    const second = await ask();

    expect(second.text).toBe("answered by gpt-6-luna");
    expect(complete.mock.calls.map(([params]) => params.modelId)).toEqual(["gpt-6-luna"]);
    expect(offered).toHaveBeenCalledTimes(1);
  });

  it("asks again for another account, which may offer the chosen model", async () => {
    const offered = vi.fn(async () => ["gpt-6-luna"]);
    const complete = vi.fn(async (params: { modelId: string; accessToken: string }) => {
      if (params.accessToken === tokenFor("acct-1") && params.modelId === REFUSED_MODEL) {
        throw modelNotOffered(REFUSED_MODEL);
      }
      return reply(`answered by ${params.modelId}`);
    });
    const { ask } = await loadBridge({ complete, offered });

    await ask(tokenFor("acct-1"));
    const other = await ask(tokenFor("acct-2"));

    expect(other.text).toBe(`answered by ${REFUSED_MODEL}`);
  });

  it("never picks a model this connection does not enable", async () => {
    const complete = refusingOnly(REFUSED_MODEL);
    const offered = vi.fn(async () => ["gpt-6-astra", "gpt-6-luna"]);
    const { ask } = await loadBridge({ complete, offered });

    expect((await ask()).text).toBe("answered by gpt-6-luna");
  });

  it.each([
    ["the account lists no model", [] as string[]],
    ["the account lists only the refused model", [REFUSED_MODEL]],
  ])("reports the model as unavailable when %s", async (_name, list) => {
    const complete = refusingOnly(REFUSED_MODEL);
    const offered = vi.fn(async () => list);
    const { ask, logger } = await loadBridge({ complete, offered });

    const error = await ask().catch((err: unknown) => err);

    expect(classifyFailure(error)).toBe("model_unavailable");
    expect(complete).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "codex_request_failed",
      undefined,
      expect.objectContaining({ model: REFUSED_MODEL, code: "model_not_found" }),
    );
  });

  it("replaces the model once and reports a second refusal", async () => {
    const complete = vi.fn(async (params: { modelId: string }) => {
      throw modelNotOffered(params.modelId);
    });
    const offered = vi.fn(async () => ["gpt-6-luna", "gpt-5.6-luna"]);
    const { ask, logger } = await loadBridge({ complete, offered });

    const error = await ask().catch((err: unknown) => err);

    expect(classifyFailure(error)).toBe("model_unavailable");
    expect(complete).toHaveBeenCalledTimes(2);
    expect(offered).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "codex_request_failed",
      undefined,
      expect.objectContaining({ model: "gpt-6-luna" }),
    );
  });

  it("does not look for another model after a failure that is not about the model", async () => {
    const complete = vi.fn(async () => {
      throw Object.assign(new Error("Unsupported parameter"), {
        httpStatus: 400,
        errorCode: "unsupported_parameter",
      });
    });
    const offered = vi.fn(async () => ["gpt-6-luna"]);
    const { ask } = await loadBridge({ complete, offered });

    await expect(ask()).rejects.toThrow();
    expect(offered).not.toHaveBeenCalled();
  });

  it("prices the reply at the rates of the model that answered", async () => {
    const complete = refusingOnly(REFUSED_MODEL);
    const offered = vi.fn(async () => ["gpt-5.6-luna"]);
    const { ask } = await loadBridge({ complete, offered });
    const replaced = await ask();

    vi.resetModules();
    const direct = await loadBridge({ complete: refusingOnly("none"), offered });
    const luna = await direct.ask(tokenFor("acct-1"), "gpt-5.6-luna");

    expect(replaced.cost).toEqual(luna.cost);
  });
});
