import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfigFromYaml } from "../src/config.js";

const ENVIRONMENT_KEY = "synthetic-environment-key";
const folders: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function load(provider: string) {
  const folder = mkdtempSync(join(tmpdir(), "free-coach-key-source-"));
  folders.push(folder);
  vi.stubEnv("LLM_PROVIDER", undefined);
  vi.stubEnv("OPENROUTER_API_KEY", undefined);
  vi.stubEnv("LLM_API_KEY", ENVIRONMENT_KEY);
  return loadConfigFromYaml({ llm: { provider, model: "vendor/model" } }, folder);
}

describe("the Free Coach key source", () => {
  it("never takes LLM_API_KEY as the Free Coach key", () => {
    expect(load("enduragent-free").llm.apiKey).toBe("");
  });

  it("still takes LLM_API_KEY for an OpenRouter lane", () => {
    expect(load("openrouter").llm.apiKey).toBe(ENVIRONMENT_KEY);
  });
});
