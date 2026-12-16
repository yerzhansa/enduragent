import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blockRealHosts, closeAll, openFreeCoachApp } from "./helpers/free-coach-composition.js";

const ENVIRONMENT_KEY = "synthetic-environment-key";

beforeEach(blockRealHosts);
afterEach(closeAll);

describe("the Free Coach key and the generic environment key", () => {
  it("lets main clear the Free Coach key although LLM_API_KEY is set", async () => {
    const app = await openFreeCoachApp({ env: { LLM_API_KEY: ENVIRONMENT_KEY } });
    try {
      await expect(
        app.lifecycle.operations.configureRuntime({
          llm: { provider: "enduragent-free", clear_credential: true },
        }),
      ).resolves.toMatchObject({ status: "applied" });
    } finally {
      await app.close();
    }
  }, 30_000);

  it("still treats LLM_API_KEY as the key of an OpenRouter lane", async () => {
    const app = await openFreeCoachApp({ env: { LLM_API_KEY: ENVIRONMENT_KEY } });
    try {
      await app.lifecycle.operations.configureRuntime({
        llm: { provider: "openrouter", model: "vendor/openrouter-model", api_key: "synthetic-key" },
      });
      await expect(
        app.lifecycle.operations.configureRuntime({
          llm: { provider: "openrouter", clear_credential: true },
        }),
      ).resolves.toMatchObject({ status: "refused", reason: "managed-by-environment" });
    } finally {
      await app.close();
    }
  }, 30_000);
});
