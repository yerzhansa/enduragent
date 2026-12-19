import {
  FREE_COACH_SIGN_IN_LINE_CREDITS,
  type FreeCoachMainEvent,
} from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCEPTANCE_ENDPOINTS,
  FAKE_OPENROUTER,
  FREE_KEY,
  MODEL_A,
  MODEL_B,
  OLD_FREE_KEY,
  OPENROUTER_KEY,
  creditsError,
  filesHolding,
  freeCoachHarness,
  granted,
  noCredits,
  removeHarnessRoots,
} from "./helpers/free-coach-main.js";

afterEach(removeHarnessRoots);

const STARTED: FreeCoachMainEvent[] = [
  { kind: "sign-in-started" },
  { kind: "sign-in-phase", phase: "waiting-for-browser" },
  { kind: "sign-in-phase", phase: "completing-sign-in" },
];

function ended(status: string, extra: Record<string, number> = {}): FreeCoachMainEvent {
  return { kind: "sign-in-ended", outcome: { status, ...extra } } as FreeCoachMainEvent;
}

describe("Free Coach sign-in in the main process", () => {
  it("stores a granted key, applies Free Coach with its model, then reports the sign-in", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("granted", 44));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "granted" });

    expect(h.credits.calls).toEqual([
      {
        route: "grant",
        body: {
          code: "fixture-code",
          codeVerifier: "v".repeat(43),
          redirectUri: "http://127.0.0.1:43123/free-coach/callback",
        },
      },
    ]);
    expect(await h.slotState()).toEqual({
      slot: "enduragent-free",
      state: "configured",
      runtimeState: "active",
    });
    expect(h.daemon.state).toEqual({
      provider: "enduragent-free",
      model: MODEL_A,
      key: FREE_KEY,
      baseUrl: null,
    });
    expect(h.sent).toEqual([
      ...STARTED,
      ended("granted", { remainingCredits: 44, creditsPerUsd: 7 }),
    ]);
    expect(h.usage).toEqual([
      { name: "provider_connected", properties: { provider: "enduragent-free" } },
    ]);
    expect(await filesHolding(h.root, FREE_KEY)).toEqual([]);
  });

  it("reports a rotated key with its remaining credits", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("rotated", 32));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "rotated" });

    expect(h.daemon.state.key).toBe(FREE_KEY);
    expect(h.sent.at(-1)).toEqual(ended("rotated", { remainingCredits: 32, creditsPerUsd: 7 }));
    expect(h.usage).toEqual([
      { name: "provider_connected", properties: { provider: "enduragent-free" } },
    ]);
  });

  it("keeps the stored key while a reply runs, retries the apply, and reports only once it lands", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("granted", 44));
    h.daemon.busyAnswers = 3;
    const keyWhenReported: string[] = [];
    h.onSend((event) => {
      if (event.kind === "sign-in-ended") keyWhenReported.push(h.daemon.state.key);
    });

    await expect(h.flows.signIn()).resolves.toEqual({ status: "granted" });

    expect(keyWhenReported).toEqual([FREE_KEY]);
    expect(h.clock.sleeps).toEqual([250, 500]);
    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent.at(-1)).toEqual(ended("granted", { remainingCredits: 44, creditsPerUsd: 7 }));
  });

  it("ends as not saved, not as not finished, and keeps the state from before when the key cannot be stored", async () => {
    const h = await freeCoachHarness({ failVaultWrite: true });
    h.credits.grants.push(granted("granted", 44));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "not-saved" });

    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state.provider).toBe("anthropic");
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent.at(-1)).toEqual({
      kind: "sign-in-ended",
      outcome: { status: "not-saved", refusal: "storage-failed" },
    });
    expect(h.usage).toEqual([]);
  });

  it.each([
    { status: "refused", reason: "encryption-unavailable" },
    { status: "uncertain", reason: "storage-uncertain" },
  ] as const)(
    "carries the vault's $status $reason answer after a granted sign-in, with no provider_connected event",
    async (answer) => {
      const h = await freeCoachHarness({
        processVault: (vault) => ({
          ...vault,
          writeCredential: async (input) => ({ slot: input.slot, ...answer }),
        }),
      });
      h.credits.grants.push(granted("granted", 44));

      await expect(h.flows.signIn()).resolves.toEqual({ status: "not-saved" });

      expect(h.daemon.configures).toEqual([]);
      expect(h.sent.at(-1)).toEqual({
        kind: "sign-in-ended",
        outcome: { status: "not-saved", refusal: answer.reason },
      });
      expect(h.usage).toEqual([]);
    },
  );

  it("reports the sign-in first and repairs the vault's failed state in the background", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("granted", 44));
    h.daemon.busyAnswers = 2;
    let configuresWhenReported = -1;
    h.onSend((event) => {
      if (event.kind === "sign-in-ended") configuresWhenReported = h.daemon.configures.length;
    });

    await h.flows.signIn();

    expect(configuresWhenReported).toBe(3);
    await vi.waitFor(async () => expect((await h.slotState())?.runtimeState).toBe("active"));
    expect(h.daemon.configures.length).toBe(4);
    expect(h.daemon.configures[3]).toEqual({
      llm: { provider: "enduragent-free", api_key: FREE_KEY, base_url: null },
    });
  });

  it("reports the sign-in while the first reply it lets through is still running", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("granted", 44));
    h.daemon.busyAnswers = 1;
    let endTurn: () => void = () => undefined;
    h.daemon.holds.set(
      3,
      new Promise<void>((resolve) => {
        endTurn = resolve;
      }),
    );

    await expect(h.flows.signIn()).resolves.toEqual({ status: "granted" });

    expect(h.sent.at(-1)).toEqual(ended("granted", { remainingCredits: 44, creditsPerUsd: 7 }));
    await vi.waitFor(() => expect(h.daemon.configures.length).toBe(3));
    expect(h.sent.filter((event) => event.kind === "sign-in-ended")).toHaveLength(1);
    endTurn();
    await vi.waitFor(async () => expect((await h.slotState())?.runtimeState).toBe("active"));
  });

  it("does not retry a refusal other than a busy runtime, ends as not switched, and frees the guard at once", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("granted", 44));
    h.daemon.refuseWith = "credential-required";

    await expect(h.flows.signIn()).resolves.toEqual({ status: "not-switched" });

    expect(h.daemon.configures).toHaveLength(2);
    expect(h.clock.sleeps).toEqual([]);
    expect(h.sent.at(-1)).toEqual(ended("not-switched"));
    expect(h.usage).toEqual([]);
    h.daemon.refuseWith = null;
    h.credits.erases.push({ ok: true, answer: { status: "erased" } });
    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });
  });

  it("gives up at the limit while the runtime stays busy, ends as not switched, and keeps a slot no other lane replaced", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("granted", 44));
    h.daemon.busy = true;

    await expect(h.flows.signIn()).resolves.toEqual({ status: "not-switched" });

    expect(h.clock.now()).toBeGreaterThanOrEqual(120_000);
    expect(h.sent.at(-1)).toEqual(ended("not-switched"));
    expect(h.usage).toEqual([]);
    h.daemon.busy = false;
    await h.switchCommit.settled();
    expect((await h.slotState())?.state).toBe("configured");
    h.credits.grants.push(granted("rotated", 40));
    await expect(h.flows.signIn()).resolves.toEqual({ status: "rotated" });
  });

  it("gives up at the limit, ends as not switched, and removes the new slot when another lane is selected", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("openrouter", OPENROUTER_KEY);
    h.credits.grants.push(granted("granted", 44));
    h.daemon.busy = true;
    h.onSend((event) => {
      if (event.kind === "sign-in-ended") h.daemon.busy = false;
    });

    await expect(h.flows.signIn()).resolves.toEqual({ status: "not-switched" });
    expect(h.usage).toEqual([]);
    await h.switchCommit.settled();

    expect((await h.slotState())?.state).toBe("missing");
    expect(h.daemon.state.provider).toBe("openrouter");
  });

  it("keeps a selected lane when the account has no credits left", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("openrouter", OPENROUTER_KEY);
    h.credits.grants.push(noCredits());

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCreditsKept" });

    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state).toMatchObject({ provider: "openrouter", key: OPENROUTER_KEY });
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent).toEqual([...STARTED, ended("noCreditsKept")]);
    expect(h.sent.some((event) => event.kind === "switch-committed")).toBe(false);
    expect(h.usage).toEqual([]);
  });

  it("keeps a selected lane and stores no key for a rotated answer at the sign-in line", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("openrouter", OPENROUTER_KEY);
    h.credits.grants.push(granted("rotated", FREE_COACH_SIGN_IN_LINE_CREDITS));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCreditsKept" });

    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state).toMatchObject({ provider: "openrouter", key: OPENROUTER_KEY });
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent).toEqual([...STARTED, ended("noCreditsKept")]);
    expect(h.usage).toEqual([]);
    expect(await filesHolding(h.root, FREE_KEY)).toEqual([]);
  });

  it("switches to Free Coach for a rotated answer one credit above the sign-in line", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("openrouter", OPENROUTER_KEY);
    const credits = FREE_COACH_SIGN_IN_LINE_CREDITS + 1;
    h.credits.grants.push(granted("rotated", credits));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "rotated" });

    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: FREE_KEY });
    expect(h.sent.at(-1)).toEqual(
      ended("rotated", { remainingCredits: credits, creditsPerUsd: 7 }),
    );
  });

  it.each([
    ["Free Coach is selected", { provider: "enduragent-free" as const, key: OLD_FREE_KEY }],
    ["no AI works", {}],
  ])("stores a rotated key at the sign-in line when %s", async (_label, daemon) => {
    const h = await freeCoachHarness({ daemon });
    h.credits.grants.push(granted("rotated", FREE_COACH_SIGN_IN_LINE_CREDITS));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "rotated" });

    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: FREE_KEY });
    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent.at(-1)).toEqual(
      ended("rotated", { remainingCredits: FREE_COACH_SIGN_IN_LINE_CREDITS, creditsPerUsd: 7 }),
    );
  });

  it("stores nothing and ends as not saved for a rotated answer at the sign-in line when the lane cannot be read", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(granted("rotated", FREE_COACH_SIGN_IN_LINE_CREDITS));
    h.daemon.snapshotFails = true;

    await expect(h.flows.signIn()).resolves.toEqual({ status: "not-saved" });

    expect(h.daemon.configures).toEqual([]);
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent.at(-1)).toEqual({
      kind: "sign-in-ended",
      outcome: { status: "not-saved", refusal: "runtime-unavailable" },
    });
    expect(h.usage).toEqual([]);
  });

  it("changes nothing and ends as no credits unchanged when the selected lane cannot be read", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(noCredits());
    h.daemon.snapshotFails = true;

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCreditsUnchanged" });

    expect(h.daemon.configures).toEqual([]);
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent.at(-1)).toEqual(ended("noCreditsUnchanged"));
    expect(h.usage).toEqual([]);
  });

  it("selects a keyless Free Coach when no AI works and the account has no credits left", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(noCredits());

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCredits" });

    expect(h.daemon.configures).toEqual([
      { llm: { provider: "enduragent-free", model: MODEL_A, base_url: null } },
    ]);
    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: "" });
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent.at(-1)).toEqual(ended("noCredits"));
    expect(h.usage).toEqual([]);
  });

  it("clears an old Free Coach key from the runtime, then the slot, then applies a new model", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", OLD_FREE_KEY);
    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: OLD_FREE_KEY });
    h.credits.grants.push(noCredits(MODEL_B));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "noCredits" });

    expect(h.daemon.configures).toEqual([
      { llm: { provider: "enduragent-free", clear_credential: true } },
      { llm: { provider: "enduragent-free", model: MODEL_B, base_url: null } },
    ]);
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: "", model: MODEL_B });
    await h.vault.reapplyConfigured();
    expect(h.daemon.state.key).toBe("");
    expect(await filesHolding(h.root, OLD_FREE_KEY)).toEqual([]);
  });

  it("keeps a keyless Free Coach selected across a relaunch with an OpenRouter key stored", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("openrouter", OPENROUTER_KEY);
    h.daemon.state.provider = "enduragent-free";
    h.daemon.state.key = "";

    await h.vault.reapplyConfigured();

    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: "" });
  });

  it("stores no key when free credits are paused for new accounts", async () => {
    const h = await freeCoachHarness();
    h.credits.grants.push(creditsError("grants_paused"), creditsError("grants_paused"));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "paused" });
    await expect(h.flows.signIn()).resolves.toEqual({ status: "paused" });

    expect(h.daemon.configures).toEqual([]);
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent.at(-1)).toEqual(ended("paused"));
    expect(h.usage).toEqual([
      { name: "free_grants_paused_shown" },
      { name: "free_grants_paused_shown" },
    ]);
  });

  it.each([
    ["a Google code the service does not accept", "google_auth_failed", "failed"],
    ["a request the service cannot read", "invalid_request", "failed"],
    ["a sign-in the service turns away for now", "rate_limited", "rate-limited"],
    ["a service that cannot be reached", "unavailable", "unavailable"],
  ] as const)("%s stores no key and records no event", async (_label, code, status) => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", OLD_FREE_KEY);
    h.credits.grants.push(creditsError(code));

    await expect(h.flows.signIn()).resolves.toEqual({ status });

    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state.key).toBe(OLD_FREE_KEY);
    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent.at(-1)).toEqual(ended(status));
    expect(h.usage).toEqual([]);
  });

  it("a sign-in the service turns away for now keeps the current key", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", OLD_FREE_KEY);
    h.credits.grants.push({ ok: false, failure: { kind: "unreachable" } });

    await expect(h.flows.signIn()).resolves.toEqual({ status: "unavailable" });

    expect(h.daemon.state.key).toBe(OLD_FREE_KEY);
    expect(h.usage).toEqual([]);
  });

  it.each(["canceled", "not-finished"] as const)(
    "a Google step that ends %s stores nothing and reaches no Credits route",
    async (google) => {
      const h = await freeCoachHarness({ google });

      await expect(h.flows.signIn()).resolves.toEqual({ status: google });

      expect(h.credits.calls).toEqual([]);
      expect(h.sent.at(-1)).toEqual(ended(google));
    },
  );

  it("runs one Google step at a time, shared by sign-in and delete", async () => {
    const h = await freeCoachHarness();
    const returnFromBrowser = h.google.holdBrowser();
    h.credits.grants.push(granted("granted", 44));

    const first = h.flows.signIn();
    await vi.waitFor(() => expect(h.sent).toEqual(STARTED.slice(0, 2)));
    await expect(h.flows.signIn()).resolves.toEqual({ status: "reopened" });
    expect(h.google.opened).toEqual([
      "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic",
    ]);
    await expect(h.flows.deleteAccount()).resolves.toEqual({
      status: "refused",
      reason: "busy",
    });
    await expect(h.flows.signOut()).resolves.toEqual({ status: "refused", reason: "busy" });
    returnFromBrowser();
    await expect(first).resolves.toEqual({ status: "granted" });

    h.credits.erases.push({ ok: false, failure: { kind: "unreachable" } });
    const returnFromErase = h.google.holdBrowser();
    h.credits.erases.length = 0;
    h.credits.erases.push(creditsError("unauthorized"), { ok: true, answer: { status: "erased" } });
    const deleting = h.flows.deleteAccount();
    await vi.waitFor(() =>
      expect(h.sent.at(-1)).toEqual({ kind: "delete-phase", phase: "google-for-erase" }),
    );
    await expect(h.flows.signIn()).resolves.toEqual({ status: "refused", reason: "busy" });
    returnFromErase();
    await expect(deleting).resolves.toEqual({ status: "erased" });
  });

  it("cancels the waiting Google step", async () => {
    const h = await freeCoachHarness();
    const returnFromBrowser = h.google.holdBrowser();

    const signingIn = h.flows.signIn();
    await vi.waitFor(() => expect(h.sent).toEqual(STARTED.slice(0, 2)));
    expect(h.flows.cancel()).toBe(true);
    returnFromBrowser();

    await expect(signingIn).resolves.toEqual({ status: "canceled" });
    expect(h.flows.cancel()).toBe(false);
    expect(h.credits.calls).toEqual([]);
  });

  it("sends the fake OpenRouter on every Free Coach apply in acceptance mode", async () => {
    const h = await freeCoachHarness({ endpoints: ACCEPTANCE_ENDPOINTS });
    h.credits.grants.push(granted("granted", 44), noCredits(MODEL_B));
    h.daemon.busyAnswers = 1;

    await h.flows.signIn();
    await h.flows.signIn();

    const freeCoachApplies = h.daemon.configures.filter(
      (request) =>
        request.llm?.provider === "enduragent-free" && request.llm.clear_credential !== true,
    );
    expect(freeCoachApplies.length).toBeGreaterThanOrEqual(3);
    for (const request of freeCoachApplies) expect(request.llm?.base_url).toBe(FAKE_OPENROUTER);
  });

  it("refuses to start when Free Coach is not offered", async () => {
    const h = await freeCoachHarness({
      endpoints: {
        googleClientId: null,
        creditsOrigin: "https://credits.enduragent.icu",
        catalogCreditsOrigin: null,
        openRouterBaseUrl: null,
        authorizeLog: null,
      },
    });

    await expect(h.flows.signIn()).resolves.toEqual({ status: "refused", reason: "not-offered" });
    expect(h.sent).toEqual([]);
  });
});
