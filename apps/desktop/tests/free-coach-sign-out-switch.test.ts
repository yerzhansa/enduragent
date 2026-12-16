import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import {
  FREE_KEY,
  OPENROUTER_KEY,
  filesHolding,
  freeCoachHarness,
  removeHarnessRoots,
  type FreeCoachHarness,
} from "./helpers/free-coach-main.js";

afterEach(removeHarnessRoots);

const OPENROUTER_SELECTION = {
  catalogRevision: 1,
  provider: "openrouter" as const,
  model: "synthetic/openrouter-model",
  endpoint: { mode: "default" as const },
};

type SwitchPath = readonly [string, (h: FreeCoachHarness) => Promise<unknown>];

const SWITCH_PATHS: readonly SwitchPath[] = [
  [
    "a credential write with a selection",
    (h) =>
      h.vault.writeCredential({
        slot: "anthropic",
        value: "sk-ant-synthetic",
        selection: {
          catalogRevision: 1,
          provider: "anthropic",
          model: "synthetic/claude",
          endpoint: { mode: "automatic" },
        },
      }),
  ],
  [
    "a selection apply through the vault",
    async (h) => {
      await h.vault.writeCredential(
        { slot: "openrouter", value: OPENROUTER_KEY },
        { activate: false },
      );
      return h.vault.applyLlmSelection(OPENROUTER_SELECTION, {} as never);
    },
  ],
  [
    "ChatGPT activate or login",
    (h) =>
      h.credentials.applyExplicit({ llm: { provider: "openai-codex", model: "gpt-synthetic" } }),
  ],
  [
    "Claude CLI activate",
    (h) =>
      h.credentials.applyExplicit({ llm: { provider: "claude-cli", model: "claude-synthetic" } }),
  ],
  [
    "the OpenRouter browser or code sign-in store",
    (h) =>
      h.vault.writeCredential({
        slot: "openrouter",
        value: OPENROUTER_KEY,
        selection: OPENROUTER_SELECTION,
      }),
  ],
];

describe("Free Coach sign out", () => {
  it("clears the runtime key first, then the slot, and calls no Credits route", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);

    await expect(h.flows.signOut()).resolves.toEqual({ status: "signed-out" });

    expect(h.daemon.configures).toEqual([
      { llm: { provider: "enduragent-free", clear_credential: true } },
    ]);
    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: "" });
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent).toEqual([{ kind: "signed-out" }]);
    expect(h.credits.calls).toEqual([]);
    expect(await filesHolding(h.root, FREE_KEY)).toEqual([]);
  });

  it("keeps the slot while a reply runs and retries until the runtime lets go", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.daemon.busyAnswers = 2;

    await expect(h.flows.signOut()).resolves.toEqual({ status: "signed-out" });

    expect(h.clock.sleeps).toEqual([250, 500]);
    expect(h.daemon.configures).toHaveLength(3);
    expect((await h.slotState())?.state).toBe("missing");
    expect(h.sent).toEqual([{ kind: "signed-out" }]);
  });

  it("keeps the key and state when the runtime stays busy past the limit", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.daemon.busy = true;

    await expect(h.flows.signOut()).resolves.toEqual({
      status: "refused",
      reason: "not-finished",
    });

    expect(h.daemon.state.key).toBe(FREE_KEY);
    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent).toEqual([]);
  });
});

describe("switching from Free Coach to another lane", () => {
  it.each(SWITCH_PATHS)(
    "%s applies the other lane, then deletes the slot and reports the switch",
    async (_label, switchLane) => {
      const h = await freeCoachHarness();
      await h.storeKey("enduragent-free", FREE_KEY);

      await switchLane(h);
      await h.switchCommit.settled();

      expect(h.daemon.state.provider).not.toBe("enduragent-free");
      expect((await h.slotState())?.state).toBe("missing");
      expect(h.sent).toEqual([{ kind: "switch-committed" }]);
      expect(h.credits.calls).toEqual([]);
      expect(await filesHolding(h.root, FREE_KEY)).toEqual([]);
    },
  );

  it.each(SWITCH_PATHS)(
    "%s from a keyless Free Coach reports the switch with no slot to delete",
    async (_label, switchLane) => {
      const h = await freeCoachHarness({ daemon: { provider: "enduragent-free", key: "" } });

      await switchLane(h);
      await h.switchCommit.settled();

      expect(h.daemon.state.provider).not.toBe("enduragent-free");
      expect(h.sent).toEqual([{ kind: "switch-committed" }]);
    },
  );

  it.each<[string, ConfigureRuntimeRpcParams]>([
    ["an intervals-only request", { intervals: { athlete_id: "i1998" } }],
    ["a session-only request", { session: { idleMinutes: 30 } }],
    ["a Free Coach model request", { llm: { provider: "enduragent-free", model: "synthetic/b" } }],
  ])("%s reports nothing", async (_label, request) => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);

    await h.credentials.applyExplicit(request);
    await h.switchCommit.settled();

    expect(h.sent).toEqual([]);
    expect((await h.slotState())?.state).toBe("configured");
  });

  it("a credential clear reports nothing", async () => {
    const h = await freeCoachHarness();
    await h.vault.writeCredential({ slot: "openrouter", value: OPENROUTER_KEY });
    await h.storeKey("enduragent-free", FREE_KEY);

    await h.credentials.clearCredential("enduragent-free");
    await h.switchCommit.settled();

    expect(h.sent).toEqual([]);
  });

  it("a failed or canceled switch keeps the slot and reports nothing", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);
    h.daemon.refuseWith = "credential-required";
    const request = { llm: { provider: "openrouter", api_key: OPENROUTER_KEY } } as const;

    await expect(h.credentials.applyExplicit(request)).rejects.toThrow();
    h.daemon.refuseWith = null;
    const canceled = new AbortController();
    canceled.abort();
    await expect(h.credentials.applyExplicit(request, canceled.signal)).rejects.toThrow();
    await h.switchCommit.settled();

    expect(h.daemon.state).toMatchObject({ provider: "enduragent-free", key: FREE_KEY });
    expect((await h.slotState())?.state).toBe("configured");
    expect(h.sent).toEqual([]);
  });
});

describe("the Free Coach slot at launch", () => {
  it("deletes a slot whose provider is not selected", async () => {
    const h = await freeCoachHarness({ daemon: { provider: "openrouter", key: OPENROUTER_KEY } });
    await h.vault.writeCredential(
      { slot: "enduragent-free", value: FREE_KEY },
      { activate: false },
    );

    h.switchCommit.launchRule();
    await h.switchCommit.settled();

    expect((await h.slotState())?.state).toBe("missing");
    expect(await filesHolding(h.root, FREE_KEY)).toEqual([]);
  });

  it("keeps the slot when the runtime cannot be read", async () => {
    const h = await freeCoachHarness({ daemon: { provider: "openrouter", key: OPENROUTER_KEY } });
    await h.vault.writeCredential(
      { slot: "enduragent-free", value: FREE_KEY },
      { activate: false },
    );
    h.daemon.snapshotFails = true;

    h.switchCommit.launchRule();
    await h.switchCommit.settled();

    expect((await h.slotState())?.state).toBe("configured");
  });

  it("keeps the slot when no provider reads as selected", async () => {
    const h = await freeCoachHarness();
    await h.vault.writeCredential(
      { slot: "enduragent-free", value: FREE_KEY },
      { activate: false },
    );

    h.switchCommit.launchRule();
    await h.switchCommit.settled();

    expect((await h.slotState())?.state).toBe("configured");
  });

  it("keeps the slot while Free Coach is selected", async () => {
    const h = await freeCoachHarness();
    await h.storeKey("enduragent-free", FREE_KEY);

    h.switchCommit.launchRule();
    await h.switchCommit.settled();

    expect((await h.slotState())?.state).toBe("configured");
  });
});
