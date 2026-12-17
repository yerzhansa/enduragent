import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FreeCoachMainEvent } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReadableCredentialVault } from "../src/main/credential-vault.js";
import type { FreeCoachLinkResult } from "../src/main/free-coach/coach-link.js";
import {
  FREE_COACH_ERASE_PENDING_FILE_NAME,
  createFreeCoachErasePending,
} from "../src/main/free-coach/erase-pending.js";
import {
  ERASED,
  FREE_KEY,
  OFFLINE,
  OLD_FREE_KEY,
  OPENROUTER_KEY,
  filesHolding,
  freeCoachHarness,
  granted,
  removeHarnessRoots,
  type FreeCoachHarness,
} from "./helpers/free-coach-main.js";
import { testClock, type TestClock } from "./helpers/free-coach-test-clock.js";

afterEach(removeHarnessRoots);

const FREE_COACH = "enduragent-free" as const;
const ERASED_ENDED: FreeCoachMainEvent = { kind: "delete-ended", outcome: "erased" };
const OPENROUTER_SELECTION = {
  catalogRevision: 1,
  provider: "openrouter" as const,
  model: "synthetic/openrouter-model",
  endpoint: { mode: "default" as const },
};

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

function quitAfterSleeps(count: number): TestClock & { readonly quit: Promise<void> } {
  const clock = testClock();
  let quit: () => void = () => undefined;
  const quitting = new Promise<void>((resolve) => {
    quit = resolve;
  });
  return {
    ...clock,
    quit: quitting,
    sleep: (ms, signal) => {
      if (clock.sleeps.length + 1 >= count) {
        clock.sleeps.push(ms);
        quit();
        return never();
      }
      return clock.sleep(ms, signal);
    },
  };
}

function quitAtSlotRemoval(): {
  readonly wrap: (vault: ReadableCredentialVault) => ReadableCredentialVault;
  readonly quit: Promise<void>;
} {
  let quit: () => void = () => undefined;
  const quitting = new Promise<void>((resolve) => {
    quit = resolve;
  });
  return {
    quit: quitting,
    wrap: (vault) => ({
      ...vault,
      deleteCredential: () => {
        quit();
        return never();
      },
    }),
  };
}

async function markerFile(h: FreeCoachHarness): Promise<string | null> {
  try {
    return await readFile(join(h.root, FREE_COACH_ERASE_PENDING_FILE_NAME), "utf8");
  } catch {
    return null;
  }
}

function erasedEventsSent(h: FreeCoachHarness): number {
  return h.sent.filter((event) => event.kind === "delete-ended" && event.outcome === "erased")
    .length;
}

function erasedUsage(h: FreeCoachHarness): number {
  return h.usage.filter((event) => event.name === "enduragent_account_erased").length;
}

async function freeCoachWithKey(options: Parameters<typeof freeCoachHarness>[0] = {}) {
  const h = await freeCoachHarness({
    daemon: { provider: FREE_COACH, key: OLD_FREE_KEY },
    ...options,
  });
  await h.storeKey(FREE_COACH, OLD_FREE_KEY);
  return h;
}

function relaunchOffline(
  h: FreeCoachHarness,
  options: Parameters<FreeCoachHarness["relaunch"]>[0] = {},
) {
  h.credits.catalogs.push(OFFLINE);
  return h.relaunch(options);
}

async function expectErasedAfterRelaunch(h: FreeCoachHarness): Promise<void> {
  const relaunched = await relaunchOffline(h);

  expect(await filesHolding(h.root, OLD_FREE_KEY)).toEqual([]);
  expect((await h.slotState(relaunched.vault))?.state).toBe("missing");
  expect(h.daemon.state.key).toBe("");
  expect(h.daemon.configures).not.toContainEqual(
    expect.objectContaining({ llm: expect.objectContaining({ api_key: OLD_FREE_KEY }) }),
  );
  expect(h.sent.at(-1)).toEqual(ERASED_ENDED);
  expect(erasedEventsSent(h)).toBe(1);
  expect(erasedUsage(h)).toBe(1);
  expect(await markerFile(h)).toBeNull();
}

describe("a quit during Delete Enduragent account", () => {
  it("keeps the key and leaves no marker when the app quits before the erase answers", async () => {
    const h = await freeCoachWithKey();
    let erasing: () => void = () => undefined;
    const asked = new Promise<void>((resolve) => {
      erasing = resolve;
    });
    h.credits.client.erase = () => {
      erasing();
      return never();
    };

    void h.flows.deleteAccount();
    await asked;
    const relaunched = await relaunchOffline(h);

    expect((await h.slotState(relaunched.vault))?.state).toBe("configured");
    expect(h.daemon.state).toMatchObject({ provider: FREE_COACH, key: OLD_FREE_KEY });
    expect(await markerFile(h)).toBeNull();
    expect(erasedEventsSent(h)).toBe(0);
    expect(erasedUsage(h)).toBe(0);
  });

  it("removes the key on the next launch when the app quits after erased, before the removal", async () => {
    const removal = quitAtSlotRemoval();
    const h = await freeCoachWithKey({ processVault: removal.wrap });
    h.credits.erases.push(ERASED);

    void h.flows.deleteAccount();
    await removal.quit;

    expect(await markerFile(h)).not.toBeNull();
    await expectErasedAfterRelaunch(h);
  });

  it("removes the key on the next launch when the app quits while the removal waits for a reply", async () => {
    const clock = quitAfterSleeps(3);
    const h = await freeCoachWithKey({ clock });
    h.credits.client.erase = async () => {
      h.daemon.busy = true;
      return ERASED;
    };

    void h.flows.deleteAccount();
    await clock.quit;

    expect((await h.slotState())?.state).toBe("configured");
    await expectErasedAfterRelaunch(h);
  });

  it("tells the coach once on the next launch when the app quits before the coach heard of the erase", async () => {
    const h = await freeCoachWithKey({ answerCoachEvents: false });
    h.credits.erases.push(ERASED);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });
    expect(await filesHolding(h.root, OLD_FREE_KEY)).toEqual([]);
    expect(erasedUsage(h)).toBe(1);

    await expectErasedAfterRelaunch(h);
  });

  it("leaves no marker once the coach heard of the erase", async () => {
    const h = await freeCoachWithKey();
    h.credits.erases.push(ERASED);

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });
    await vi.waitFor(async () => expect(await markerFile(h)).toBeNull());
    await relaunchOffline(h);

    expect(erasedEventsSent(h)).toBe(1);
    expect(erasedUsage(h)).toBe(1);
  });

  it("finishes the removal on the next launch when it failed after erased", async () => {
    const h = await freeCoachWithKey();
    h.credits.erases.push(ERASED);
    h.daemon.refuseWith = "ownership-unavailable";

    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "failed" });
    h.daemon.refuseWith = null;

    await expectErasedAfterRelaunch(h);
  });

  it("refuses a sign-in while a launch finishes the removal", async () => {
    let releaseRetry: () => void = () => undefined;
    const clock = testClock();
    const h = await freeCoachWithKey({
      clock: {
        ...clock,
        sleep: () =>
          new Promise<void>((resolve) => {
            releaseRetry = resolve;
          }),
      },
    });
    await h.erasePending.save("remove-key");
    h.daemon.busyAnswers = 1;
    h.credits.catalogs.push(OFFLINE);

    const launching = h.flows.launch();
    await vi.waitFor(() => expect(h.daemon.configures).toHaveLength(1));
    await expect(h.flows.signIn()).resolves.toEqual({ status: "refused", reason: "busy" });
    releaseRetry();
    await launching;

    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent).toEqual([ERASED_ENDED]);
    expect(erasedUsage(h)).toBe(1);
  });
});

describe("a quit during a switch", () => {
  it("removes the Free Coach key on the next launch when the app quits before the removal", async () => {
    const removal = quitAtSlotRemoval();
    const h = await freeCoachWithKey({ processVault: removal.wrap });

    await h.vault.writeCredential({
      slot: "openrouter",
      value: OPENROUTER_KEY,
      selection: OPENROUTER_SELECTION,
    });
    await removal.quit;
    expect((await h.slotState())?.state).toBe("configured");

    const relaunched = await h.relaunch();

    expect(await filesHolding(h.root, OLD_FREE_KEY)).toEqual([]);
    expect((await h.slotState(relaunched.vault))?.state).toBe("missing");
    expect(h.daemon.state).toMatchObject({ provider: "openrouter", key: OPENROUTER_KEY });
  });
});

describe("a quit during a sign-in", () => {
  it("keeps the stored key when the app quits while Google waits", async () => {
    const h = await freeCoachWithKey();
    h.google.holdBrowser();
    h.credits.grants.push(granted("granted", 40));

    void h.flows.signIn();
    const relaunched = await relaunchOffline(h);

    expect((await h.slotState(relaunched.vault))?.state).toBe("configured");
    expect(h.daemon.state).toMatchObject({ provider: FREE_COACH, key: OLD_FREE_KEY });
  });

  it("keeps a new account's key after an erase whose removal failed", async () => {
    const h = await freeCoachWithKey();
    h.credits.erases.push(ERASED);
    h.daemon.refuseWith = "ownership-unavailable";
    await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "failed" });
    h.daemon.refuseWith = null;
    h.credits.grants.push(granted("granted", 40));

    await expect(h.flows.signIn()).resolves.toEqual({ status: "granted" });
    const relaunched = await relaunchOffline(h);

    expect(await relaunched.vault.readCredential(FREE_COACH)).toBe(FREE_KEY);
    expect(h.daemon.state).toMatchObject({ provider: FREE_COACH, key: FREE_KEY });
    expect(await filesHolding(h.root, OLD_FREE_KEY)).toEqual([]);
    expect(await markerFile(h)).toBeNull();
  });

  it("removes a new key that no lane selects when the app quits before it applied", async () => {
    const clock = quitAfterSleeps(2);
    const h = await freeCoachHarness({ daemon: { provider: "openrouter" }, clock });
    await h.storeKey("openrouter", OPENROUTER_KEY);
    h.credits.grants.push(granted("granted", 40));
    h.daemon.observe = (request) => {
      if (request.llm?.provider === FREE_COACH) h.daemon.busy = true;
    };

    void h.flows.signIn();
    await clock.quit;
    h.daemon.observe = () => undefined;
    const relaunched = await h.relaunch();

    expect(await filesHolding(h.root, FREE_KEY)).toEqual([]);
    expect((await h.slotState(relaunched.vault))?.state).toBe("missing");
    expect(h.daemon.state).toMatchObject({ provider: "openrouter", key: OPENROUTER_KEY });
  });
});

type SignInQuit = "while Google waits" | "before the key write" | "right after the key write";

function quitAtSignIn(point: SignInQuit) {
  let quit: () => void = () => undefined;
  const quitting = new Promise<void>((resolve) => {
    quit = resolve;
  });
  const wrap = (vault: ReadableCredentialVault): ReadableCredentialVault => ({
    ...vault,
    writeCredential: async (input, behavior) => {
      if (input.slot !== FREE_COACH || point === "while Google waits") {
        return vault.writeCredential(input, behavior);
      }
      if (point === "right after the key write") await vault.writeCredential(input, behavior);
      quit();
      return never();
    },
  });
  return { wrap, quit: quitting, release: quit };
}

describe("a quit during a sign-in after an erase whose key removal failed", () => {
  it.each<SignInQuit>(["while Google waits", "before the key write", "right after the key write"])(
    "never brings the erased key back when the app quits %s",
    async (point) => {
      const signIn = quitAtSignIn(point);
      const h = await freeCoachWithKey({ processVault: signIn.wrap });
      h.credits.erases.push(ERASED);
      h.daemon.refuseWith = "ownership-unavailable";
      await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "failed" });
      h.daemon.refuseWith = null;
      h.credits.grants.push(granted("granted", 40));
      if (point === "while Google waits") h.google.holdBrowser();

      void h.flows.signIn();
      if (point === "while Google waits") signIn.release();
      await signIn.quit;
      const relaunched = await relaunchOffline(h);

      expect(await relaunched.vault.readCredential(FREE_COACH)).not.toBe(OLD_FREE_KEY);
      expect(h.daemon.state.key).not.toBe(OLD_FREE_KEY);
    },
  );
});

describe("the erase marker", () => {
  it("holds only its step, nothing about the key", async () => {
    const h = await freeCoachWithKey();
    const marker = createFreeCoachErasePending(h.root);

    await expect(marker.save("remove-key")).resolves.toBe(true);

    expect(JSON.parse((await markerFile(h)) ?? "null")).toEqual({
      schemaVersion: 1,
      step: "remove-key",
    });
    await expect(marker.read()).resolves.toBe("remove-key");
    await expect(marker.forget()).resolves.toBe(true);
    await expect(marker.read()).resolves.toBeNull();
  });

  it.each<FreeCoachLinkResult>(["refused", "not-delivered"])(
    "stays until the coach accepts the erase when the coach answers %s",
    async (answer) => {
      const h = await freeCoachWithKey({ coachAnswer: answer });
      h.credits.erases.push(ERASED);
      const forget = vi.spyOn(h.erasePending, "forget");

      await expect(h.flows.deleteAccount()).resolves.toEqual({ status: "erased" });
      await new Promise((resolve) => setImmediate(resolve));

      expect(forget).not.toHaveBeenCalled();
      await expect(h.erasePending.read()).resolves.toBe("tell-coach");
      expect(erasedEventsSent(h)).toBe(1);

      await relaunchOffline(h);
      await vi.waitFor(async () => expect(await markerFile(h)).toBeNull());

      expect(erasedEventsSent(h)).toBe(2);
      expect(erasedUsage(h)).toBe(1);
    },
  );

  it("reads a file it does not know as no marker", async () => {
    const h = await freeCoachWithKey();
    const marker = createFreeCoachErasePending(h.root);
    const path = join(h.root, FREE_COACH_ERASE_PENDING_FILE_NAME);

    for (const text of ["{", "[]", '{"schemaVersion":2,"step":"remove-key"}', '{"step":"x"}']) {
      await writeFile(path, text);
      await expect(marker.read()).resolves.toBeNull();
    }
  });
});
