import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import type { OpenRouterCreditStatus } from "@enduragent/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OPENROUTER_FREE_ROUTE_FILE_NAME,
  createOpenRouterFreeConsentStore,
  createOpenRouterFreeRoute,
  openRouterKeyFingerprint,
  forgettingOpenRouterConsent,
  withOpenRouterFreeRoute,
} from "../src/main/openrouter-free-route.js";

const KEY = `sk-or-v1-${"3".repeat(64)}`;
const OTHER_KEY = `sk-or-v1-${"4".repeat(64)}`;
const APPLY_REQUEST = {
  llm: { provider: "openrouter", free_route: false },
} as const satisfies ConfigureRuntimeRpcParams;

const roots: string[] = [];

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "enduragent-openrouter-free-route-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function harness(initialCredit: OpenRouterCreditStatus) {
  const root = await temporaryRoot();
  const store = createOpenRouterFreeConsentStore(root);
  let credit = initialCredit;
  let storedKey: string | undefined = KEY;
  const readStoredKey = vi.fn(async () => storedKey);
  const readCreditStatus = vi.fn(async (_key: string) => credit);
  const applyRoute = vi.fn(async () => true);
  const freeRoute = createOpenRouterFreeRoute({
    store,
    readStoredKey,
    readCreditStatus,
    applyRoute,
  });
  return {
    root,
    store,
    freeRoute,
    readStoredKey,
    readCreditStatus,
    applyRoute,
    setCredit(next: OpenRouterCreditStatus) {
      credit = next;
    },
    setStoredKey(next: string | undefined) {
      storedKey = next;
    },
    async routesFree(request: ConfigureRuntimeRpcParams = APPLY_REQUEST): Promise<boolean> {
      return (await withOpenRouterFreeRoute(store, request)).llm?.free_route === true;
    },
  };
}

describe("OpenRouter free route", () => {
  it.each([
    ["never-paid", "never-paid"],
    ["paid", "payment-required"],
    ["unknown", null],
  ] as const)("offers a %s account the %s free model", async (credit, offer) => {
    const subject = await harness(credit);
    await expect(subject.freeRoute.view()).resolves.toEqual({ credit, inUse: false, offer });
    expect(subject.readCreditStatus).toHaveBeenCalledWith(KEY);
    expect(subject.applyRoute).not.toHaveBeenCalled();
  });

  it("offers nothing without a readable key or credit status", async () => {
    const signedOut = { credit: "unknown", inUse: false, offer: null };
    const subject = await harness("never-paid");
    subject.readCreditStatus.mockRejectedValueOnce(new Error("offline"));
    await expect(subject.freeRoute.view()).resolves.toEqual(signedOut);
    subject.readStoredKey.mockRejectedValueOnce(new Error("vault locked"));
    await expect(subject.freeRoute.view()).resolves.toEqual(signedOut);
    subject.setStoredKey(undefined);
    await expect(subject.freeRoute.view()).resolves.toEqual(signedOut);
    await expect(subject.freeRoute.accept()).resolves.toBeNull();
    expect(subject.readCreditStatus).toHaveBeenCalledOnce();
    expect(subject.applyRoute).not.toHaveBeenCalled();
    await expect(subject.store.load()).resolves.toBeNull();
  });

  it("stores consent for the stored key's fingerprint and routes that key to the free model", async () => {
    const subject = await harness("never-paid");
    await expect(subject.routesFree()).resolves.toBe(false);

    await expect(subject.freeRoute.accept()).resolves.toEqual({
      credit: "never-paid",
      inUse: true,
      offer: null,
    });
    expect(subject.applyRoute).toHaveBeenCalledOnce();
    await expect(subject.store.load()).resolves.toEqual({
      key: openRouterKeyFingerprint(KEY),
      acceptedWhile: "never-paid",
    });
    const file = await readFile(join(subject.root, OPENROUTER_FREE_ROUTE_FILE_NAME), "utf8");
    expect(file).not.toContain(KEY);

    await expect(subject.routesFree()).resolves.toBe(true);
    await expect(
      subject.routesFree({ llm: { provider: "openrouter", api_key: KEY, model: "any/model" } }),
    ).resolves.toBe(true);
    const restarted = createOpenRouterFreeConsentStore(subject.root);
    await expect(withOpenRouterFreeRoute(restarted, APPLY_REQUEST)).resolves.toEqual({
      llm: { provider: "openrouter", free_route: true },
    });
    await expect(subject.freeRoute.view()).resolves.toEqual({
      credit: "never-paid",
      inUse: true,
      offer: null,
    });
    expect(subject.applyRoute).toHaveBeenCalledOnce();
  });

  it("keeps a free-model choice made while a focus re-read after Add credits is still reading", async () => {
    const subject = await harness("paid");
    const reads: Array<(credit: OpenRouterCreditStatus) => void> = [];
    subject.readCreditStatus.mockImplementation(
      () => new Promise<OpenRouterCreditStatus>((resolve) => reads.push(resolve)),
    );
    subject.freeRoute.creditsPageOpened();
    const focusRead = subject.freeRoute.view();
    const choice = subject.freeRoute.accept();
    const settle = async (credit: OpenRouterCreditStatus): Promise<void> => {
      await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0));
      reads.pop()?.(credit);
    };
    await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const firstAnswered = reads.length;
    await settle("paid");
    await (firstAnswered === 2 ? choice : focusRead);
    await settle("paid");
    await Promise.all([focusRead, choice]);

    await expect(choice).resolves.toMatchObject({ inUse: true });
    await expect(subject.store.load()).resolves.toMatchObject({ acceptedWhile: "paid" });
    await expect(subject.routesFree()).resolves.toBe(true);
    subject.readCreditStatus.mockResolvedValue("paid");
    await expect(subject.freeRoute.view()).resolves.toMatchObject({ inUse: true });

    subject.freeRoute.creditsPageOpened();
    await subject.freeRoute.accept();
    await expect(
      subject.freeRoute.view(),
      "a choice made after Add credits stands",
    ).resolves.toMatchObject({ inUse: true });
  });

  it("never adds the free route to a Free Coach request, and still routes the OpenRouter lane", async () => {
    const subject = await harness("never-paid");
    await subject.freeRoute.accept();
    const freeCoach = {
      llm: { provider: "enduragent-free", api_key: KEY, model: "synthetic/free-model" },
    } as const satisfies ConfigureRuntimeRpcParams;
    const freeCoachModel = {
      llm: { provider: "enduragent-free", model: "synthetic/free-model" },
    } as const satisfies ConfigureRuntimeRpcParams;

    await expect(withOpenRouterFreeRoute(subject.store, freeCoach)).resolves.toEqual(freeCoach);
    await expect(withOpenRouterFreeRoute(subject.store, freeCoachModel)).resolves.toEqual(
      freeCoachModel,
    );
    await expect(subject.store.load()).resolves.not.toBeNull();
    await expect(subject.routesFree({ llm: { free_route: false } })).resolves.toBe(true);
    await expect(subject.routesFree()).resolves.toBe(true);
  });

  it("forgets consent when another OpenRouter key is stored or OpenRouter is disconnected", async () => {
    const subject = await harness("never-paid");
    await subject.freeRoute.accept();
    const newKey = {
      llm: { provider: "openrouter", api_key: OTHER_KEY },
    } as const satisfies ConfigureRuntimeRpcParams;
    await expect(withOpenRouterFreeRoute(subject.store, newKey)).resolves.toEqual(newKey);
    await expect(subject.routesFree()).resolves.toBe(false);
    await expect(subject.store.load()).resolves.toBeNull();

    await subject.freeRoute.accept();
    const intervalsOnly = {
      intervals: { athlete_id: "i123" },
    } as const satisfies ConfigureRuntimeRpcParams;
    await expect(withOpenRouterFreeRoute(subject.store, intervalsOnly)).resolves.toEqual(
      intervalsOnly,
    );
    const otherDisconnect = {
      llm: { provider: "openai", clear_credential: true },
    } as const satisfies ConfigureRuntimeRpcParams;
    await expect(withOpenRouterFreeRoute(subject.store, otherDisconnect)).resolves.toEqual(
      otherDisconnect,
    );
    await expect(subject.routesFree()).resolves.toBe(true);
    const disconnect = {
      llm: { provider: "openrouter", clear_credential: true },
    } as const satisfies ConfigureRuntimeRpcParams;
    await expect(withOpenRouterFreeRoute(subject.store, disconnect)).resolves.toEqual(disconnect);
    const cleared: string[] = [];
    const clear = forgettingOpenRouterConsent(subject.store, async (credential: string) => {
      cleared.push(credential);
      return "cleared" as const;
    });
    await expect(clear("openai")).resolves.toBe("cleared");
    await expect(subject.routesFree()).resolves.toBe(true);
    await expect(clear("openrouter")).resolves.toBe("cleared");
    expect(cleared).toEqual(["openai", "openrouter"]);
    await expect(subject.routesFree()).resolves.toBe(false);
  });

  it("drops consent and re-applies the route when the stored key changes", async () => {
    const subject = await harness("never-paid");
    await subject.freeRoute.accept();
    subject.setStoredKey(OTHER_KEY);
    await expect(subject.freeRoute.view()).resolves.toEqual({
      credit: "never-paid",
      inUse: false,
      offer: "never-paid",
    });
    expect(subject.applyRoute).toHaveBeenCalledTimes(2);
    await expect(subject.routesFree()).resolves.toBe(false);
  });

  it("keeps a paid account's consent across re-reads until the athlete comes back from adding credits", async () => {
    const subject = await harness("paid");
    await expect(subject.freeRoute.accept()).resolves.toEqual({
      credit: "paid",
      inUse: true,
      offer: null,
    });
    for (let read = 0; read < 2; read += 1) {
      await expect(subject.freeRoute.view()).resolves.toEqual({
        credit: "paid",
        inUse: true,
        offer: null,
      });
    }
    expect(subject.applyRoute).toHaveBeenCalledOnce();
    await expect(subject.routesFree()).resolves.toBe(true);

    subject.freeRoute.creditsPageOpened();
    await expect(subject.freeRoute.view()).resolves.toEqual({
      credit: "paid",
      inUse: false,
      offer: "payment-required",
    });
    expect(subject.applyRoute).toHaveBeenCalledTimes(2);
    await expect(subject.routesFree()).resolves.toBe(false);
    await subject.freeRoute.view();
    expect(subject.applyRoute).toHaveBeenCalledTimes(2);
  });

  it("keeps a never-paid account's consent until its credits arrive", async () => {
    const subject = await harness("never-paid");
    await subject.freeRoute.accept();
    subject.freeRoute.creditsPageOpened();
    await expect(subject.freeRoute.view()).resolves.toEqual({
      credit: "never-paid",
      inUse: true,
      offer: null,
    });
    subject.setCredit("unknown");
    await expect(subject.freeRoute.view()).resolves.toEqual({
      credit: "unknown",
      inUse: true,
      offer: null,
    });
    expect(subject.applyRoute).toHaveBeenCalledOnce();
    await expect(subject.routesFree()).resolves.toBe(true);

    subject.setCredit("paid");
    await expect(subject.freeRoute.view()).resolves.toEqual({
      credit: "paid",
      inUse: false,
      offer: "payment-required",
    });
    expect(subject.applyRoute).toHaveBeenCalledTimes(2);
    await expect(subject.routesFree()).resolves.toBe(false);
  });

  it("forgets consent when the free route cannot be applied", async () => {
    const subject = await harness("never-paid");
    subject.applyRoute.mockResolvedValueOnce(false);
    await expect(subject.freeRoute.accept()).resolves.toBeNull();
    await expect(subject.store.load()).resolves.toBeNull();
    await expect(subject.routesFree()).resolves.toBe(false);

    subject.applyRoute.mockRejectedValueOnce(new Error("coach restarting"));
    await expect(subject.freeRoute.accept()).resolves.toBeNull();
    await expect(subject.routesFree()).resolves.toBe(false);
  });
});
