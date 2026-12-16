import { afterEach, describe, expect, it } from "vitest";
import { heldTurnFailureKind } from "../src/turn-failure-kind.js";
import {
  recordingFreeCoachPort,
  refusal,
  removeScriptedEngineHomes,
  reply,
  scriptedEngine,
} from "./helpers/free-coach-engine.js";

const MODEL = "vendor/openrouter-model";
const FALLBACK = "vendor/second-model";
const DATA_POLICY =
  "No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy";

afterEach(removeScriptedEngineHomes);

function openRouterLane(answer: () => Response) {
  const { port, calls } = recordingFreeCoachPort({ payment: "used-up", model: "changed" });
  const engine = scriptedEngine({
    provider: "openrouter",
    model: MODEL,
    fallbackModels: [FALLBACK],
    answer,
    freeCoach: port,
  });
  return { ...engine, calls };
}

describe("the OpenRouter lane with Free Coach in the build", () => {
  it("holds a 402 as Add credits", async () => {
    const { chat, calls } = openRouterLane(() => refusal(402));
    const { error } = await chat("desktop");
    expect(error?.kind).toBe("openrouter-credits");
    expect(heldTurnFailureKind("openrouter-credits")).toBe("billing");
    expect(calls).toEqual([]);
  });

  it.each([401, 403])("reads a %s as provider auth", async (status) => {
    const { chat, calls } = openRouterLane(() =>
      refusal(status, { metadata: { limit_source: "openrouter_key_limit" } }),
    );
    const { error } = await chat("desktop");
    expect(error?.kind).toBe("provider-auth");
    expect(calls).toEqual([]);
  });

  it("keeps the free data-policy refusal on the free route", async () => {
    const { chat } = openRouterLane(() => refusal(404, { message: DATA_POLICY }));
    const { error } = await chat("desktop");
    expect(error?.kind).toBe("openrouter-free-data-policy");
  });

  it("sends the same request body as before", async () => {
    const { chat, chatRequests, calls } = openRouterLane(() => reply(MODEL));
    await chat("desktop");
    const [request] = chatRequests();
    expect(request?.body).toMatchObject({
      model: MODEL,
      models: [FALLBACK],
      usage: { include: true },
    });
    expect(request?.body).not.toHaveProperty("provider");
    expect(request?.body).not.toHaveProperty("max_tokens");
    expect(calls).toEqual([]);
  });
});
