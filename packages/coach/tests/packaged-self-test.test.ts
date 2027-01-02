import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SELF_TEST_QUESTION,
  SELF_TEST_SCRIPTED_ANSWER,
  SelfTestRpcResultSchema,
} from "@enduragent/coach-contract";
import { loadConfigFromYaml } from "@enduragent/core";
import {
  createPackagedSelfTestOperation,
  sendsOnlyToLoopback,
  type SelfTestModel,
} from "../src/packaged-self-test.js";

const LOOPBACK = "http://127.0.0.1:43123";
const runtime = () => ({ node: "24.18.0", electron: "44.9.1", v8: "15.0" });
const replyFailed = {
  schemaVersion: 2,
  type: "self-test-terminal",
  ok: false,
  error: { code: "REPLY_FAILED", message: "packaged self-test did not get the scripted answer" },
} as const;

function scriptedModel(
  answer: () => Promise<string> = async () => SELF_TEST_SCRIPTED_ANSWER,
  route: Partial<Pick<SelfTestModel, "provider" | "baseUrl">> = {},
) {
  const ask = vi.fn(async (_question: string) => answer());
  const model: SelfTestModel = { provider: "deepseek", baseUrl: LOOPBACK, ask, ...route };
  return { model, ask };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("packaged self-test operation", () => {
  it("asks the scripted model one question and reports the reply suite", async () => {
    const { model, ask } = scriptedModel();
    const checkWorkoutStore = vi.fn(async () => {});
    const operation = createPackagedSelfTestOperation({
      model: () => model,
      checkWorkoutStore,
      runtime,
    });
    const events: unknown[] = [];
    const result = await operation((event) => events.push(event));
    expect(SelfTestRpcResultSchema.parse(result)).toEqual({
      schemaVersion: 2,
      type: "self-test-terminal",
      ok: true,
      runtime: runtime(),
      suites: { reply: { cases: 1, passed: 1 } },
    });
    expect(ask).toHaveBeenCalledOnce();
    expect(ask).toHaveBeenCalledWith(SELF_TEST_QUESTION);
    expect(checkWorkoutStore).toHaveBeenCalledOnce();
    expect(events).toEqual([
      { phase: "started", completed: 0, total: 1 },
      { phase: "completed", completed: 1, total: 1 },
    ]);
  });

  it("checks the workout store only after the answer arrived", async () => {
    const order: string[] = [];
    const { model } = scriptedModel(async () => {
      order.push("ask");
      return SELF_TEST_SCRIPTED_ANSWER;
    });
    const operation = createPackagedSelfTestOperation({
      model: () => model,
      checkWorkoutStore: async () => {
        order.push("store");
      },
      runtime,
    });
    await operation();
    expect(order).toEqual(["ask", "store"]);
  });

  it("shares one execution between concurrent callers and clears after settlement", async () => {
    const { model, ask } = scriptedModel();
    const operation = createPackagedSelfTestOperation({
      model: () => model,
      checkWorkoutStore: async () => {},
      runtime,
    });
    const firstEvents: unknown[] = [];
    const secondEvents: unknown[] = [];
    await Promise.all([
      operation((event) => firstEvents.push(event)),
      operation((event) => secondEvents.push(event)),
    ]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(firstEvents).toHaveLength(2);
    expect(secondEvents).toHaveLength(2);
    await operation();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["another text", async () => "a different answer"],
    ["an empty answer", async () => ""],
    [
      "a failed request",
      async () => {
        throw new Error("synthetic-private-value");
      },
    ],
  ])("fails with REPLY_FAILED on %s", async (_name, answer) => {
    const { model, ask } = scriptedModel(answer);
    const checkWorkoutStore = vi.fn(async () => {});
    const operation = createPackagedSelfTestOperation({
      model: () => model,
      checkWorkoutStore,
      runtime,
    });
    const result = await operation();
    expect(result).toEqual(replyFailed);
    expect(ask).toHaveBeenCalledOnce();
    expect(checkWorkoutStore).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("synthetic-private-value");
  });

  it("fails with REPLY_FAILED when the app has no model", async () => {
    const operation = createPackagedSelfTestOperation({
      model: () => undefined,
      checkWorkoutStore: async () => {},
      runtime,
    });
    await expect(operation()).resolves.toEqual(replyFailed);
  });

  it.each([
    ["an endpoint that is not a loopback address", { baseUrl: "https://api.deepseek.com" }],
    ["a host name that only starts like loopback", { baseUrl: "http://127.0.0.1.example.com" }],
    ["localhost, which can resolve elsewhere", { baseUrl: "http://localhost:43123" }],
    ["no base address, so the provider default", { baseUrl: undefined }],
    ["an address that does not parse", { baseUrl: "not a url" }],
    ["a file address", { baseUrl: "file://127.0.0.1/model" }],
    ["claude-cli with a loopback base_url", { provider: "claude-cli" }],
    ["codex-agent with a loopback base_url", { provider: "codex-agent" }],
    ["openai-codex with a loopback base_url", { provider: "openai-codex" }],
    ["anthropic, which ignores base_url", { provider: "anthropic" }],
    ["openai, which ignores base_url", { provider: "openai" }],
    ["google, which ignores base_url", { provider: "google" }],
  ])("sends nothing and fails at once for %s", async (_name, route) => {
    const { model, ask } = scriptedModel(undefined, route);
    const operation = createPackagedSelfTestOperation({
      model: () => model,
      checkWorkoutStore: async () => {},
      runtime,
    });
    await expect(operation()).resolves.toEqual(replyFailed);
    expect(ask).not.toHaveBeenCalled();
  });

  it.each(["deepseek", "qwen", "minimax", "kimi", "zai", "openrouter", "enduragent-free"])(
    "lets %s reach a loopback scripted model",
    (provider) => {
      expect(sendsOnlyToLoopback({ provider, baseUrl: LOOPBACK })).toBe(true);
    },
  );

  it("reads an LLM_BASE_URL override from the resolved config and refuses it", () => {
    vi.stubEnv("LLM_BASE_URL", "https://api.deepseek.com");
    const config = loadConfigFromYaml({
      data_source: "store",
      llm: { provider: "deepseek", model: "deepseek-v4-flash", base_url: LOOPBACK },
    });
    expect(config.llm.baseUrl).toBe("https://api.deepseek.com");
    expect(
      sendsOnlyToLoopback({ provider: config.llm.provider, baseUrl: config.llm.baseUrl }),
    ).toBe(false);
  });

  it("fails with its own code when the workout store cannot be used", async () => {
    const { model } = scriptedModel();
    const operation = createPackagedSelfTestOperation({
      model: () => model,
      checkWorkoutStore: async () => {
        throw new Error("synthetic-private-value");
      },
      runtime,
    });
    const result = await operation();
    expect(SelfTestRpcResultSchema.parse(result)).toEqual({
      schemaVersion: 2,
      type: "self-test-terminal",
      ok: false,
      error: {
        code: "WORKOUT_STORE_FAILED",
        message: "packaged self-test could not use the workout store",
      },
    });
    expect(JSON.stringify(result)).not.toContain("synthetic-private-value");
  });

  it("returns a fixed runner error when the check itself breaks", async () => {
    const { model } = scriptedModel();
    const operation = createPackagedSelfTestOperation({
      model: () => model,
      checkWorkoutStore: async () => {},
      runtime: () => ({ node: "", electron: "44.9.1", v8: "15.0" }),
    });
    await expect(operation()).resolves.toEqual({
      schemaVersion: 2,
      type: "self-test-terminal",
      ok: false,
      error: { code: "RUNNER_ERROR", message: "packaged self-test failed" },
    });
  });
});
