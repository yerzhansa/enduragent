import type { ConfigureRuntimeRpcResult } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import {
  removeServiceFolders,
  serviceHarness,
  TEST_CREDITS_PER_USD,
  TEST_STARTER_CREDITS,
} from "./helpers/free-coach-service.js";

const MODEL_B = "vendor/free-coach-model-b";
const APPLIED: ConfigureRuntimeRpcResult = {
  schemaVersion: 3,
  status: "applied",
  applied: { llm: true, intervals: false, session: false },
};

afterEach(removeServiceFolders);

describe("the Free Coach model hold while an apply is pending", () => {
  it("lets the message go once the runtime selects another model, while the apply still runs", async () => {
    let land: (result: ConfigureRuntimeRpcResult) => void = () => undefined;
    const h = serviceHarness({
      readCatalog: async () => ({
        model: MODEL_B,
        creditsPerUsd: TEST_CREDITS_PER_USD,
        starterCredits: TEST_STARTER_CREDITS,
        freeGrants: "open",
      }),
      configureRuntime: () =>
        new Promise((resolve) => {
          land = resolve;
        }),
    });
    await h.signIn({
      status: "granted",
      remainingCredits: 40,
      creditsPerUsd: TEST_CREDITS_PER_USD,
    });
    const failed = h.runtime.model;
    await expect(h.service.enginePort.modelFailed({ model: failed })).resolves.toBe("changed");
    expect(h.service.view().modelUpdate).toBe("applying");
    expect(h.service.blockedHold()).toBe("model");

    h.runtime.model = MODEL_B;
    expect(h.service.view().modelUpdate).toBe("applying");
    expect(h.service.blockedHold()).toBeNull();

    h.runtime.model = failed;
    expect(h.service.blockedHold()).toBe("model");
    h.runtime.provider = "openrouter";
    expect(h.service.blockedHold()).toBeNull();

    h.runtime.provider = "enduragent-free";
    h.runtime.model = MODEL_B;
    land(APPLIED);
    await h.settled();
    expect(h.service.view().modelUpdate).toBeNull();
    expect(h.service.blockedHold()).toBeNull();
  });
});
