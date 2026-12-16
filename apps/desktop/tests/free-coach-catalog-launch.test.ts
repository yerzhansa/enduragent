import { afterEach, describe, expect, it } from "vitest";
import {
  ACCEPTANCE_ENDPOINTS,
  CATALOG,
  FREE_KEY,
  MODEL_A,
  MODEL_B,
  OPENROUTER_KEY,
  PRODUCTION_ENDPOINTS,
  freeCoachHarness,
  removeHarnessRoots,
} from "./helpers/free-coach-main.js";

afterEach(removeHarnessRoots);

const FREE_COACH_ON_MODEL_A = {
  provider: "enduragent-free" as const,
  model: MODEL_A,
  key: FREE_KEY,
};

describe("the Free Coach catalog read at launch", () => {
  it("reads once when the app starts with Free Coach and applies a new model", async () => {
    const h = await freeCoachHarness({ daemon: FREE_COACH_ON_MODEL_A });
    h.credits.catalogs.push(CATALOG(MODEL_B));

    await h.flows.launch();
    await expect(h.flows.readCatalog()).resolves.toBe(false);

    expect(h.credits.calls).toEqual([{ route: "catalog" }]);
    expect(h.sent).toEqual([
      {
        kind: "catalog",
        model: MODEL_B,
        creditsPerUsd: 100,
        starterCredits: 50,
        freeGrants: "open",
        creditsOrigin: null,
      },
    ]);
    expect(h.daemon.configures).toEqual([
      { llm: { provider: "enduragent-free", model: MODEL_B, base_url: null } },
    ]);
    expect(h.daemon.state.model).toBe(MODEL_B);
  });

  it("names the fake Credits origin in acceptance mode", async () => {
    const h = await freeCoachHarness({
      daemon: FREE_COACH_ON_MODEL_A,
      endpoints: ACCEPTANCE_ENDPOINTS,
    });
    h.credits.catalogs.push(CATALOG(MODEL_A));

    await h.flows.launch();

    expect(h.sent).toEqual([expect.objectContaining({ creditsOrigin: "http://127.0.0.1:41001" })]);
    expect(h.daemon.configures).toEqual([]);
  });

  it("makes no read for another lane until an AI choice shows, then reads once", async () => {
    const h = await freeCoachHarness({ daemon: { provider: "openrouter", key: OPENROUTER_KEY } });

    await h.flows.launch();
    expect(h.credits.calls).toEqual([]);

    h.credits.catalogs.push(CATALOG(MODEL_B));
    await expect(h.flows.readCatalog()).resolves.toBe(true);
    await expect(h.flows.readCatalog()).resolves.toBe(false);

    expect(h.credits.calls).toEqual([{ route: "catalog" }]);
    expect(h.daemon.configures).toEqual([]);
  });

  it("keeps the stored model when the read fails", async () => {
    const h = await freeCoachHarness({ daemon: FREE_COACH_ON_MODEL_A });
    h.credits.catalogs.push({ ok: false, failure: { kind: "unreachable" } });

    await h.flows.launch();

    expect(h.sent).toEqual([]);
    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state.model).toBe(MODEL_A);
  });

  it("retries a new model while a Telegram reply runs until it applies", async () => {
    const h = await freeCoachHarness({ daemon: FREE_COACH_ON_MODEL_A });
    h.credits.catalogs.push(CATALOG(MODEL_B));
    h.daemon.busyAnswers = 3;

    await h.flows.launch();

    expect(h.clock.sleeps).toEqual([250, 500, 1_000]);
    expect(h.daemon.state.model).toBe(MODEL_B);
  });

  it("keeps the stored model when the runtime stays busy past the limit", async () => {
    const h = await freeCoachHarness({ daemon: FREE_COACH_ON_MODEL_A });
    h.credits.catalogs.push(CATALOG(MODEL_B));
    h.daemon.busy = true;

    await h.flows.launch();

    expect(h.clock.now()).toBeGreaterThanOrEqual(120_000);
    expect(h.daemon.state.model).toBe(MODEL_A);
  });

  it("never reads in a build with no Google client ID", async () => {
    const h = await freeCoachHarness({
      daemon: FREE_COACH_ON_MODEL_A,
      endpoints: { ...PRODUCTION_ENDPOINTS, googleClientId: null },
    });

    await h.flows.launch();
    await expect(h.flows.readCatalog()).resolves.toBe(false);

    expect(h.credits.calls).toEqual([]);
  });
});
