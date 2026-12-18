import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FreeCoachCreditsResult } from "@enduragent/core";
import type { FreeCoachEraseAnswer } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ERASED,
  FREE_KEY,
  OPENROUTER_KEY,
  creditsError,
  filesHolding,
  freeCoachHarness,
  granted,
  removeHarnessRoots,
} from "./helpers/free-coach-main.js";

afterEach(removeHarnessRoots);

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

const GOOGLE_CODE = {
  code: "fixture-code",
  codeVerifier: "v".repeat(43),
  redirectUri: "http://127.0.0.1:43123/free-coach/callback",
};

describe("deleting the Enduragent account from the main process", () => {
  it("erases with the stored key before anything changes on this computer", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    const seenAtErase: string[] = [];
    const erase = h.credits.client.erase;
    h.credits.client.erase = async (body, signal) => {
      seenAtErase.push(h.daemon.state.key, String(h.daemon.configures.length));
      return erase(body, signal);
    };
    h.credits.erases.push(ERASED);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });

    expect(h.credits.calls).toEqual([{ route: "erase", body: { key: FREE_KEY } }]);
    expect(seenAtErase).toEqual([FREE_KEY, "0"]);
    expect(h.daemon.configures).toEqual([
      { llm: { provider: "enduragent-free", clear_credential: true } },
    ]);
    expect(h.daemon.state.key).toBe("");
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent).toEqual([
      { kind: "delete-started" },
      { kind: "delete-phase", phase: "erase-with-key" },
      { kind: "delete-ended", outcome: "erased" },
    ]);
    expect(h.usage).toEqual([{ name: "enduragent_account_erased" }]);
    expect(await filesHolding(h.root, FREE_KEY)).toEqual([]);
  });

  it.each<[string, FreeCoachCreditsResult<FreeCoachEraseAnswer>]>([
    ["offline", { ok: false, failure: { kind: "unreachable" } }],
    ["unavailable", creditsError("unavailable")],
    ["turned away for now", creditsError("rate_limited")],
    ["a malformed answer", { ok: false, failure: { kind: "malformed" } }],
  ])("keeps the key when the erase is %s", async (_label, answer) => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.credits.erases.push(answer);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "failed" });

    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state.key).toBe(FREE_KEY);
    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent.at(-1)).toEqual({ kind: "delete-ended", outcome: "failed" });
    expect(h.usage).toEqual([]);
  });

  it("erases through Google when the key moved to another computer", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.credits.erases.push(creditsError("unauthorized"), ERASED);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });

    expect(h.credits.calls).toEqual([
      { route: "erase", body: { key: FREE_KEY } },
      { route: "erase", body: GOOGLE_CODE },
    ]);
    expect(h.sent).toEqual([
      { kind: "delete-started" },
      { kind: "delete-phase", phase: "erase-with-key" },
      { kind: "delete-phase", phase: "google-for-erase" },
      { kind: "delete-phase", phase: "erase-with-code" },
      { kind: "delete-ended", outcome: "erased" },
    ]);
    expect((await h.slotState())?.state).toBe("missing");
  });

  it("goes to Google directly when no key is stored", async () => {
    const h = await freeCoachHarness();
    h.credits.erases.push(ERASED);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });

    expect(h.credits.calls).toEqual([{ route: "erase", body: GOOGLE_CODE }]);
    expect(h.usage).toEqual([{ name: "enduragent_account_erased" }]);
  });

  it("keeps the key when the Google step is canceled", async () => {
    const h = await freeCoachHarness({ google: "canceled" });
    await h.storeKey("enduragent-free", FREE_KEY);
    h.credits.erases.push(creditsError("unauthorized"));

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "canceled" });

    expect(h.daemon.state.key).toBe(FREE_KEY);
    expect(h.sent.at(-1)).toEqual({ kind: "delete-ended", outcome: "canceled" });
  });

  it("waits for a running reply, clears the runtime key, then removes the slot", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.credits.erases.push(ERASED);
    h.daemon.busyAnswers = 40;
    const slotFile = join(h.root, "credentials-v1", "enduragent-free.bin");
    const slotWhileBusy: boolean[] = [];
    h.daemon.observe = async () => {
      if (h.daemon.busyAnswers > 0) slotWhileBusy.push(await fileExists(slotFile));
    };

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });

    expect(h.clock.now()).toBeGreaterThan(120_000);
    expect(h.daemon.configures).toHaveLength(41);
    expect(slotWhileBusy).toHaveLength(40);
    expect(slotWhileBusy.every(Boolean)).toBe(true);
    expect(h.daemon.state.key).toBe("");
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent.at(-1)).toEqual({ kind: "delete-ended", outcome: "erased" });
  });

  it("is refused while a sign-in runs", async () => {
    const h = await freeCoachHarness();
    const returnFromBrowser = h.google.holdBrowser();
    h.credits.grants.push(granted("granted", 44));

    const signingIn = h.flows.signIn();
    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "refused", reason: "busy" });
    returnFromBrowser();
    await signingIn;

    expect(h.credits.calls.map((call) => call.route)).toEqual(["grant"]);
  });

  it("leaves the chat and Plan files on this computer byte for byte", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    const home = join(h.root, "home");
    await mkdir(join(home, "chat"), { recursive: true });
    await mkdir(join(home, "plans"), { recursive: true });
    const chat = join(home, "chat", "desktop.jsonl");
    const plan = join(home, "plans", "plan.json");
    await writeFile(chat, '{"text":"synthetic 1998-03-02 ride"}\n');
    await writeFile(plan, '{"weeks":[{"start":"1998-03-02"}]}\n');
    const before = [await readFile(chat), await readFile(plan)];
    h.credits.erases.push(ERASED);

    await h.flows.deleteAccount();

    expect([await readFile(chat), await readFile(plan)]).toEqual(before);
  });

  it("erases from Privacy with another lane selected and leaves that lane alone", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("openrouter", OPENROUTER_KEY);
    h.credits.erases.push(ERASED);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });

    expect(h.credits.calls).toEqual([{ route: "erase", body: GOOGLE_CODE }]);
    expect(h.daemon.configures).toEqual([]);
    expect(h.daemon.state).toMatchObject({ provider: "openrouter", key: OPENROUTER_KEY });
    expect(h.sent.at(-1)).toEqual({ kind: "delete-ended", outcome: "erased" });
    expect(h.usage).toEqual([{ name: "enduragent_account_erased" }]);
  });

  it("starts a fresh Google step for every try and never sends a code twice", async () => {
    const h = await freeCoachHarness({ google: "loopback" });
    h.credits.erases.push(
      { ok: false, failure: { kind: "unreachable" } },
      creditsError("unavailable"),
      ERASED,
    );

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "failed" });
    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "failed" });
    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });

    const states = h.google.opened.map((url) => new URL(url).searchParams.get("state"));
    expect(new Set(states).size).toBe(3);
    const bodies = h.credits.calls.map((call) => call.body as typeof GOOGLE_CODE);
    expect(new Set(bodies.map((body) => body.code)).size).toBe(3);
    expect(new Set(bodies.map((body) => body.codeVerifier)).size).toBe(3);
  });

  it("refuses a sign-in while its Google step waits and does not reopen that step", async () => {
    const h = await freeCoachHarness();
    const returnFromBrowser = h.google.holdBrowser();
    h.credits.erases.push(ERASED);

    const deleting = h.flows.deleteAccount();
    await vi.waitFor(() =>
      expect(h.sent.at(-1)).toEqual({ kind: "delete-phase", phase: "google-for-erase" }),
    );
    await expect(h.flows.signIn()).resolves.toEqual({ status: "refused", reason: "busy" });
    expect(h.google.opened).toEqual([]);
    returnFromBrowser();

    await expect(deleting).resolves.toEqual({ status: "erased" });
    expect(h.credits.calls.map((call) => call.route)).toEqual(["erase"]);
  });

  it("reopens the delete's own Google page while it waits and starts no other Google step", async () => {
    const h = await freeCoachHarness();
    const returnFromBrowser = h.google.holdBrowser();
    h.credits.erases.push(ERASED);

    const deleting = h.flows.deleteAccount();
    await vi.waitFor(() =>
      expect(h.sent.at(-1)).toEqual({ kind: "delete-phase", phase: "google-for-erase" }),
    );
    await expect(h.flows.reopen()).resolves.toBe(true);
    await expect(h.flows.reopen()).resolves.toBe(true);
    await expect(h.flows.signIn()).resolves.toEqual({ status: "refused", reason: "busy" });
    expect(h.google.opened).toEqual([
      "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic",
      "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic",
    ]);
    returnFromBrowser();

    await expect(deleting).resolves.toEqual({ status: "erased" });
    expect(h.credits.calls.map((call) => call.route)).toEqual(["erase"]);
    await expect(h.flows.reopen()).resolves.toBe(false);
    expect(h.google.opened).toHaveLength(2);
  });

  it("opens nothing on reopen once the browser came back and the code is exchanged", async () => {
    const h = await freeCoachHarness();
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const erase = h.credits.client.erase;
    h.credits.client.erase = async (body, signal) => {
      await held;
      return erase(body, signal);
    };
    h.credits.erases.push(ERASED);

    const deleting = h.flows.deleteAccount();
    await vi.waitFor(() =>
      expect(h.sent.at(-1)).toEqual({ kind: "delete-phase", phase: "erase-with-code" }),
    );
    await expect(h.flows.reopen()).resolves.toBe(false);
    answer();

    await expect(deleting).resolves.toEqual({ status: "erased" });
    expect(h.google.opened).toEqual([]);
  });

  it("opens nothing on reopen while the erase with the key runs or nothing runs", async () => {
    const h = await freeCoachHarness();
    await expect(h.flows.reopen()).resolves.toBe(false);
    await h.storeKey("enduragent-free", FREE_KEY);
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const erase = h.credits.client.erase;
    h.credits.client.erase = async (body, signal) => {
      await held;
      return erase(body, signal);
    };
    h.credits.erases.push(ERASED);

    const deleting = h.flows.deleteAccount();
    await vi.waitFor(() =>
      expect(h.sent.at(-1)).toEqual({ kind: "delete-phase", phase: "erase-with-key" }),
    );
    await expect(h.flows.reopen()).resolves.toBe(false);
    await expect(h.flows.signIn()).resolves.toEqual({ status: "refused", reason: "busy" });
    answer();

    await expect(deleting).resolves.toEqual({ status: "erased" });
    expect(h.google.opened).toEqual([]);
  });

  it("does not report an erase as done while the slot could not be removed", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.credits.erases.push(ERASED);
    h.daemon.refuseWith = "ownership-unavailable";

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "failed" });

    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent.at(-1)).toEqual({ kind: "delete-ended", outcome: "failed" });
    expect(h.usage).toEqual([]);
  });

  it("erases through Google when the stored key cannot be sent", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.credits.erases.push({ ok: false, failure: { kind: "invalid-input" } }, ERASED);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });

    expect(h.credits.calls.map((call) => call.body)).toEqual([{ key: FREE_KEY }, GOOGLE_CODE]);
    expect((await h.slotState())?.state).toBe("missing");
  });
});
