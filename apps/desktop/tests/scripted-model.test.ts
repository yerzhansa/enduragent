import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { SELF_TEST_QUESTION, SELF_TEST_SCRIPTED_ANSWER } from "@enduragent/coach-contract";
import {
  assertNoModelEnvironment,
  scriptedModelConfig,
  selfTestFailureCode,
  startScriptedModel,
  type ScriptedModel,
} from "../scripts/support/scripted-model.js";

const started: ScriptedModel[] = [];

async function model(reply?: string | null): Promise<ScriptedModel> {
  const value = await startScriptedModel(reply);
  started.push(value);
  return value;
}

function ask(
  baseUrl: string,
  body: Record<string, unknown>,
  authorization = "Bearer synthetic-packaged-self-test",
) {
  return fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const question = {
  model: "deepseek-v4-flash",
  messages: [{ role: "user", content: SELF_TEST_QUESTION }],
};

afterEach(async () => {
  await Promise.all(started.splice(0).map((value) => value.close()));
});

describe("the scripted model", () => {
  it("listens only on 127.0.0.1 and gives the scripted answer", async () => {
    const scripted = await model();
    expect(new URL(scripted.baseUrl).hostname).toBe("127.0.0.1");
    const response = await ask(scripted.baseUrl, question);
    const body = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    expect(body.choices[0]?.message.content).toBe(SELF_TEST_SCRIPTED_ANSWER);
    expect(() => scripted.assertOneQuestion()).not.toThrow();
  });

  it("streams the answer when the app asks for a stream", async () => {
    const scripted = await model("another text");
    const response = await ask(scripted.baseUrl, { ...question, stream: true });
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const text = await response.text();
    expect(text).toContain('"content":"another text"');
    expect(text.trimEnd().endsWith("data: [DONE]")).toBe(true);
  });

  it("gives no answer when told to stay silent", async () => {
    const scripted = await model(null);
    await expect(ask(scripted.baseUrl, question)).rejects.toThrow();
    expect(scripted.requestCount()).toBe(1);
  });

  it.each([
    ["no request", []],
    ["two requests", [question, question]],
    ["a request with tools", [{ ...question, tools: [] }]],
    ["another question", [{ ...question, messages: [{ role: "user", content: "Hi" }] }]],
    ["an extra message", [{ ...question, messages: [...question.messages, ...question.messages] }]],
  ])("refuses %s", async (_name, requests) => {
    const scripted = await model();
    for (const body of requests) await ask(scripted.baseUrl, body);
    expect(() => scripted.assertOneQuestion()).toThrow();
  });

  it("refuses a request without the synthetic key", async () => {
    const scripted = await model();
    await ask(scripted.baseUrl, question, "Bearer another");
    expect(() => scripted.assertOneQuestion()).toThrow();
  });
});

describe("the scripted model config", () => {
  it("points a provider that honors base_url at the scripted model", () => {
    const config = parse(scriptedModelConfig("/synthetic/home", "http://127.0.0.1:4100")) as {
      llm: Record<string, string>;
      data_dir: string;
    };
    expect(config.data_dir).toBe("/synthetic/home");
    expect(config.llm).toEqual({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      api_key: "synthetic-packaged-self-test",
      base_url: "http://127.0.0.1:4100",
    });
  });
});

describe("the app environment rule", () => {
  it("accepts an environment with no model or key name", () => {
    expect(() =>
      assertNoModelEnvironment({ PATH: "/bin", ENDURAGENT_HOME: "/h", LLM_MODEL: undefined }),
    ).not.toThrow();
  });

  it.each(["LLM_BASE_URL", "LLM_PROVIDER", "DEEPSEEK_API_KEY", "openrouter_api_key"])(
    "refuses %s",
    (name) => {
      expect(() => assertNoModelEnvironment({ [name]: "set" })).toThrow(
        "the app environment names a model or a provider key",
      );
    },
  );
});

it.each([
  ['{"ok":false,"error":{"code":"REPLY_FAILED"}}\n', "REPLY_FAILED"],
  ['{"ok":false,"error":{"code":7}}\n', "unknown"],
  ["not json", "unknown"],
])("names the failed check in %j as %s", (stdout, code) => {
  expect(selfTestFailureCode(stdout)).toBe(code);
});
