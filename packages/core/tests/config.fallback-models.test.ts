import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfigFromYaml } from "../src/config.js";
import { resolveRuntimeConfig, type EffectiveRuntimeConfig } from "../src/runtime-config.js";

const KEY_ENV = [
  "OPENROUTER_API_KEY",
  "DEEPSEEK_API_KEY",
  "LLM_API_KEY",
  "LLM_PROVIDER",
  "LLM_MODEL",
];

const saved = new Map<string, string | undefined>();

beforeEach(() => {
  for (const name of KEY_ENV) {
    saved.set(name, process.env[name]);
    delete process.env[name];
  }
});

afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  saved.clear();
});

function openRouter(fallbackModels?: readonly string[] | null): EffectiveRuntimeConfig {
  return resolveRuntimeConfig({
    llm: {
      provider: "openrouter",
      model: "synthetic/first",
      ...(fallbackModels === undefined ? {} : { fallbackModels }),
    },
  });
}

describe("OpenRouter fallback models in runtime config", () => {
  it("accepts an ordered list of model ids on the OpenRouter lane", () => {
    expect(openRouter(["synthetic/second", "synthetic/third"]).llm.fallbackModels).toEqual([
      "synthetic/second",
      "synthetic/third",
    ]);
  });

  it("treats an empty list and null as no list", () => {
    expect(Object.hasOwn(openRouter([]).llm, "fallbackModels")).toBe(false);
    expect(Object.hasOwn(openRouter(null).llm, "fallbackModels")).toBe(false);
    expect(Object.hasOwn(openRouter().llm, "fallbackModels")).toBe(false);
  });

  it.each([
    ["a single string", "synthetic/second"],
    ["an empty id", ["synthetic/second", ""]],
    ["a number", [42]],
    ["a map", { first: "synthetic/second" }],
  ])("rejects %s", (_label, value) => {
    expect(() =>
      resolveRuntimeConfig({
        llm: {
          provider: "openrouter",
          model: "synthetic/first",
          fallbackModels: value as readonly string[],
        },
      }),
    ).toThrow("llm.fallbackModels must be a list of non-empty model ids.");
  });

  it("rejects a list on another provider", () => {
    expect(() =>
      resolveRuntimeConfig({
        llm: { provider: "deepseek", model: "deepseek-flash", fallbackModels: ["deepseek-pro"] },
      }),
    ).toThrow("llm.fallbackModels must be absent unless the provider is openrouter.");
  });

  it("rejects an unknown llm field next to it", () => {
    expect(() =>
      resolveRuntimeConfig({
        llm: { provider: "openrouter", fallbackModel: ["synthetic/second"] } as never,
      }),
    ).toThrow("Unknown llm field: fallbackModel.");
  });

  it("keeps the list across a same-provider change and drops it on a provider change", () => {
    const current = openRouter(["synthetic/second"]);

    expect(
      resolveRuntimeConfig({ llm: { model: "synthetic/other" } }, current).llm.fallbackModels,
    ).toEqual(["synthetic/second"]);
    expect(
      Object.hasOwn(
        resolveRuntimeConfig({ llm: { provider: "deepseek" } }, current).llm,
        "fallbackModels",
      ),
    ).toBe(false);
    expect(
      Object.hasOwn(
        resolveRuntimeConfig({ llm: { fallbackModels: null } }, current).llm,
        "fallbackModels",
      ),
    ).toBe(false);
  });

  it("moves a retired model id to its replacement, as it does for the primary", () => {
    expect(openRouter(["qwen/qwen3.8-max"]).llm.fallbackModels).toEqual(["qwen/qwen4-max"]);
  });
});

describe("OpenRouter fallback models in config.yaml", () => {
  it("reads fallback_models on the OpenRouter lane", () => {
    const config = loadConfigFromYaml({
      llm: {
        provider: "openrouter",
        model: "synthetic/first",
        api_key: "test-placeholder",
        fallback_models: ["synthetic/second"],
      },
    });

    expect(config.llm.fallbackModels).toEqual(["synthetic/second"]);
  });

  it("ignores a leftover list after switching to another provider", () => {
    const config = loadConfigFromYaml({
      llm: {
        provider: "deepseek",
        model: "deepseek-flash",
        api_key: "test-placeholder",
        fallback_models: ["synthetic/second"],
      },
    });

    expect(Object.hasOwn(config.llm, "fallbackModels")).toBe(false);
  });

  it("rejects a malformed list on the OpenRouter lane", () => {
    expect(() =>
      loadConfigFromYaml({
        llm: {
          provider: "openrouter",
          model: "synthetic/first",
          api_key: "test-placeholder",
          fallback_models: "synthetic/second",
        },
      }),
    ).toThrow("llm.fallbackModels must be a list of non-empty model ids.");
  });
});
