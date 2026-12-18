import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import type { ReadableCredentialVault } from "../src/main/credential-vault.js";
import {
  CATALOG,
  FREE_KEY,
  MODEL_A,
  MODEL_B,
  OLD_FREE_KEY,
  OPENROUTER_KEY,
  freeCoachHarness,
  granted,
  removeHarnessRoots,
  type FreeCoachHarness,
} from "./helpers/free-coach-main.js";

afterEach(removeHarnessRoots);

const RUNS = Number(process.env.FV_RUNS ?? 60);
const PROPERTY_TIMEOUT_MS = 120_000;
const FREE_COACH = "enduragent-free" as const;
const OPENROUTER_SELECTION = {
  catalogRevision: 1,
  provider: "openrouter" as const,
  model: "synthetic/openrouter-model",
  endpoint: { mode: "default" as const },
};

const VAULT_CALLS = ["writeCredential", "deleteCredential", "credentialStatuses", "readCredential"];

function orderVaultCalls(h: FreeCoachHarness, s: fc.Scheduler): void {
  const vault = h.vault as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const name of VAULT_CALLS) {
    const original = vault[name]!.bind(h.vault);
    vault[name] = async (...args: unknown[]) => {
      await s.schedule(Promise.resolve(), name);
      return original(...args);
    };
  }
}

function connectOpenRouter(h: FreeCoachHarness) {
  return h.vault.writeCredential({
    slot: "openrouter",
    value: OPENROUTER_KEY,
    selection: OPENROUTER_SELECTION,
  });
}

function signal(): { readonly reached: Promise<void>; readonly reach: () => void } {
  let reach: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  return { reached, reach };
}

function holdFirstFreeCoachRemoval() {
  const started = signal();
  const released = signal();
  let held = false;
  const wrap = (vault: ReadableCredentialVault): ReadableCredentialVault => ({
    ...vault,
    deleteCredential: async (slot, behavior) => {
      if (slot === FREE_COACH && !held) {
        held = true;
        started.reach();
        await released.reached;
      }
      return vault.deleteCredential(slot, behavior);
    },
  });
  return { wrap, started: started.reached, release: released.reach };
}

describe("a Free Coach sign-in that ends while another lane connects", () => {
  it(
    "keeps the new key when Free Coach ends up selected, and no key otherwise",
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.scheduler(), async (s) => {
          const h = await freeCoachHarness({ daemon: { provider: FREE_COACH, model: MODEL_A } });
          await h.storeKey(FREE_COACH, OLD_FREE_KEY);
          h.credits.grants.push(granted("granted", 40));
          orderVaultCalls(h, s);
          const returnFromBrowser = h.google.holdBrowser();

          const signIn = h.flows.signIn();
          const browser = s.schedule(Promise.resolve(), "Google returns").then(returnFromBrowser);
          const switched = s
            .schedule(Promise.resolve(), "athlete connects OpenRouter")
            .then(() => connectOpenRouter(h));
          const [answer] = await s.waitFor(Promise.all([signIn, switched, browser]));
          await s.waitFor(h.switchCommit.settled());
          const slot = await s.waitFor(h.vault.readCredential(FREE_COACH));
          const trace = `${s
            .report()
            .map((step) => step.label)
            .join(" → ")}\n${JSON.stringify(h.daemon.state)}`;

          if (h.daemon.state.provider === FREE_COACH && answer.status === "granted") {
            expect(slot, trace).toBe(FREE_KEY);
            expect(h.daemon.state.key, trace).toBe(FREE_KEY);
          } else {
            expect(h.daemon.state.provider, trace).toBe("openrouter");
            expect(slot, trace).toBeUndefined();
          }
        }),
        { numRuns: RUNS },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("a Free Coach sign-in that stores its key while a switch removes the old one", () => {
  it("keeps the new key once the removal goes on", async () => {
    const removal = holdFirstFreeCoachRemoval();
    const h = await freeCoachHarness({
      daemon: { provider: FREE_COACH, key: OLD_FREE_KEY },
      processVault: removal.wrap,
    });
    await h.storeKey(FREE_COACH, OLD_FREE_KEY);
    h.credits.grants.push(granted("granted", 40));
    const returnFromBrowser = h.google.holdBrowser();
    const storing = signal();
    const storeKey = h.switchCommit.storeKey;
    h.switchCommit.storeKey = (store) => {
      storing.reach();
      return storeKey(store);
    };

    const signIn = h.flows.signIn();
    await connectOpenRouter(h);
    await removal.started;
    returnFromBrowser();
    await storing.reached;
    removal.release();

    await expect(signIn).resolves.toEqual({ status: "granted" });
    await h.switchCommit.settled();
    expect(await h.vault.readCredential(FREE_COACH)).toBe(FREE_KEY);
    expect(h.daemon.state).toMatchObject({ provider: FREE_COACH, key: FREE_KEY });
  });
});

describe("the launch model update and a switch to another lane", () => {
  it(
    "never selects Free Coach again once the switch applied",
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.scheduler(), fc.boolean(), async (s, replyAtLaunch) => {
          const h = await freeCoachHarness({ daemon: { provider: FREE_COACH, model: MODEL_A } });
          await h.storeKey(FREE_COACH, OLD_FREE_KEY);
          h.credits.catalogs.push(CATALOG(MODEL_B));
          h.daemon.busy = replyAtLaunch;
          h.erasePending.read = async () => {
            await s.schedule(Promise.resolve(), "launch reads the erase marker");
            return null;
          };
          h.daemon.observe = (request) =>
            s.schedule(Promise.resolve(), `configure ${JSON.stringify(request.llm)}`).then(() => {
              return undefined;
            });
          const readCatalog = h.credits.client.readCatalog;
          h.credits.client.readCatalog = async (signal) => {
            await s.schedule(Promise.resolve(), "catalog answers");
            return readCatalog(signal);
          };
          let switchApplied = false;

          const launch = h.flows.launch();
          const replyEnds = s.schedule(Promise.resolve(), "the reply ends").then(() => {
            h.daemon.busy = false;
          });
          const athlete = (async () => {
            for (let attempt = 0; attempt < 2 && !switchApplied; attempt += 1) {
              await s.schedule(Promise.resolve(), `athlete connects OpenRouter #${attempt + 1}`);
              const written = await connectOpenRouter(h);
              switchApplied = written.status === "configured" && written.runtimeReady;
            }
          })();
          await s.waitFor(Promise.all([launch, replyEnds, athlete]));
          await s.waitFor(h.switchCommit.settled());

          if (switchApplied) {
            const trace = `${s
              .report()
              .map((step) => step.label)
              .join(" → ")}\n${JSON.stringify(h.daemon.state)}`;
            expect(h.daemon.state.provider, trace).toBe("openrouter");
            expect(h.daemon.state.key, trace).toBe(OPENROUTER_KEY);
          }
        }),
        { numRuns: RUNS },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});
