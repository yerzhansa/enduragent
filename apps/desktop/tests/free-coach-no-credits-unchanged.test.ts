import type { FreeCoachMainEvent } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import {
  MODEL_A,
  MODEL_B,
  OLD_FREE_KEY,
  freeCoachHarness,
  noCredits,
  removeHarnessRoots,
} from "./helpers/free-coach-main.js";

afterEach(removeHarnessRoots);

const UNCHANGED: FreeCoachMainEvent = {
  kind: "sign-in-ended",
  outcome: { status: "noCreditsUnchanged" },
};

describe("Free Coach sign-in with no credits that cannot switch", () => {
  it("keeps the old Free Coach key and ends as no credits unchanged when its slot cannot be removed", async () => {
    const h = await freeCoachHarness({
      processVault: (vault) => ({
        ...vault,
        deleteCredential: async (slot) => ({ slot, status: "refused", reason: "storage-failed" }),
      }),
    });
    await h.storeKey("enduragent-free", OLD_FREE_KEY);
    h.credits.grants.push(noCredits(MODEL_B));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCreditsUnchanged" });

    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: OLD_FREE_KEY });
    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent.at(-1)).toEqual(UNCHANGED);
    expect(h.usage).toEqual([]);
  });

  it("keeps the AI it had and ends as no credits unchanged when the keyless Free Coach cannot be selected", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(noCredits());
    h.daemon.refuseWith = "credential-required";

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCreditsUnchanged" });

    expect(h.daemon.configures).toEqual([
      { llm: { provider: "enduragent-free", model: MODEL_A, base_url: null } },
    ]);
    expect(h.daemon.state.provider).toBe("anthropic");
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent.at(-1)).toEqual(UNCHANGED);
    expect(h.usage).toEqual([]);
  });

  it("keeps Free Coach selected and ends as no credits unchanged when the new model cannot be applied after the old key went", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", OLD_FREE_KEY);
    h.credits.grants.push(noCredits(MODEL_B));
    h.daemon.observe = (request) => {
      if (request.llm?.model === MODEL_B) h.daemon.refuseWith = "credential-required";
    };

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCreditsUnchanged" });

    expect((await h.slotState())?.state).toBe("missing");
    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: "" });
    expect(h.daemon.state.model).not.toBe(MODEL_B);
    expect(h.sent.at(-1)).toEqual(UNCHANGED);
    expect(h.usage).toEqual([]);
  });
});
