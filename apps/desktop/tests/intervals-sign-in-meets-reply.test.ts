import { EventEmitter } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import {
  createCredentialRuntimeApplication,
  runtimeConfigurationForCredentialDeletion,
} from "../src/main/credential-runtime.js";
import {
  CredentialRuntimeRefusal,
  createCredentialVault,
  type CredentialEncryptionPort,
  type CredentialRuntimeState,
  type DesktopCredentialSlot,
} from "../src/main/credential-vault.js";
import { createIntervalsSignInRetry } from "../src/main/intervals-sign-in-retry.js";
import { runtimeConfigurationForCredential } from "../src/main/onboarding-ipc.js";
import { createSuccessorCredentialVault } from "../src/main/successor-credential-vault.js";

const OLDER = "intervals-oauth:synthetic-older-token";
const NEWER = "intervals-oauth:synthetic-newer-token";
const roots: string[] = [];

const encryption: CredentialEncryptionPort = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(value).reverse(),
  decryptString: (value) => Buffer.from(value).reverse().toString(),
};

class Coach {
  replying = false;
  key = "";
  readonly applied: ConfigureRuntimeRpcParams[] = [];

  async configure(request: ConfigureRuntimeRpcParams): Promise<void> {
    const next = request.intervals?.clear_credential ? "" : (request.intervals?.api_key ?? "");
    if (this.replying && next === "" && this.key === "") {
      throw new CredentialRuntimeRefusal("credential-required");
    }
    if (this.replying) throw new CredentialRuntimeRefusal("busy-replying");
    this.applied.push(request);
    this.key = next;
  }

  runtime() {
    return createCredentialRuntimeApplication({
      selectedLlmProvider: () => new Promise(() => undefined),
      configureRuntime: (request) => this.configure(request),
      clearRuntimeCredential: async (credential) => {
        try {
          await this.configure(runtimeConfigurationForCredentialDeletion(credential));
          return "cleared";
        } catch (error) {
          if (error instanceof CredentialRuntimeRefusal && error.reason === "credential-required") {
            return "not-active";
          }
          throw error;
        }
      },
    });
  }
}

async function desktop() {
  const root = join(
    await mkdtemp(join(await realpath(tmpdir()), "sign-in-meets-reply-")),
    "credentials-v1",
  );
  roots.push(join(root, ".."));
  const shutdown = new AbortController();
  let coach = new Coach();
  let runtime = coach.runtime();
  const runtimeState = new Map<DesktopCredentialSlot, CredentialRuntimeState>();
  const vault = createCredentialVault({
    root,
    encryption,
    runtimeState,
    applyCredential: (slot, value) =>
      signInRetry.observeFirstSend(slot, () =>
        runtime.applyExplicit(runtimeConfigurationForCredential(slot, value)),
      ),
    reapplyCredential: (slot, value, stored) =>
      signInRetry.observe(slot, () => runtime.reapplyStoredCredential(slot, value, stored)),
    clearCredential: (slot) => runtime.clearCredential(slot),
  });
  const settled = vi.fn();
  const signInRetry = createIntervalsSignInRetry(
    {
      vault,
      net: { isOnline: () => true },
      powerMonitor: new EventEmitter(),
      onSettled: settled,
    },
    shutdown.signal,
  );
  const state = async () =>
    (await vault.credentialStatuses()).find(({ slot }) => slot === "intervals-icu");
  return {
    vault,
    settled,
    state,
    waits: () => signInRetry.waitsForReply(),
    coach: () => coach,
    signIn: (value: string) =>
      vault.writeCredential({ slot: "intervals-icu", value }, { rollbackOnRuntimeRefusal: true }),
    disconnect: () => vault.deleteCredential("intervals-icu"),
    restartCoachDuringReply: async () => {
      const next = new Coach();
      next.replying = true;
      const successor = createSuccessorCredentialVault({
        root,
        encryption,
        serializeCredentialMutation: (operation) => operation(),
        credentials: next.runtime(),
        signInRetry,
      });
      await successor.reapplyConfigured();
      const statuses = await successor.credentialStatuses();
      coach = next;
      runtime = next.runtime();
      runtimeState.clear();
      for (const { slot, runtimeState: value } of statuses) {
        if (value !== null) runtimeState.set(slot, value);
      }
    },
    nextTry: async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      await vault.credentialStatuses();
    },
  };
}

const saved = (runtimeState: CredentialRuntimeState) => ({
  slot: "intervals-icu",
  state: "configured",
  runtimeState,
});
const removed = { slot: "intervals-icu", state: "missing", runtimeState: null };

describe("an intervals.icu sign-in that meets a reply", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  it("is kept, and connects by itself when the reply has ended", async () => {
    const app = await desktop();
    app.coach().replying = true;

    await expect(app.signIn(NEWER)).resolves.toMatchObject({
      status: "configured",
      runtimeReady: false,
    });
    await app.nextTry();
    expect(await app.state()).toEqual(saved("failed"));
    expect(app.waits()).toBe(true);

    app.coach().replying = false;
    await app.nextTry();
    await vi.waitFor(() => expect(app.settled).toHaveBeenCalledOnce());
    expect(await app.state()).toEqual(saved("active"));
    expect(app.coach().applied).toEqual([{ intervals: { api_key: NEWER } }]);
  });

  it("is not sent any more when the athlete removes it during the reply", async () => {
    const app = await desktop();
    app.coach().replying = true;
    await app.signIn(NEWER);

    await expect(app.disconnect()).resolves.toMatchObject({ status: "deleted" });
    expect(await app.state()).toEqual(removed);

    app.coach().replying = false;
    await app.nextTry();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(app.coach().applied).toEqual([]);
    expect(app.waits()).toBe(false);
  });

  it("gives way to a newer sign-in", async () => {
    const app = await desktop();
    app.coach().replying = true;
    await app.signIn(OLDER);
    await app.nextTry();
    await app.signIn(NEWER);

    app.coach().replying = false;
    await app.nextTry();
    await vi.waitFor(() => expect(app.settled).toHaveBeenCalledOnce());
    expect(app.coach().applied).toEqual([{ intervals: { api_key: NEWER } }]);
  });

  it("never does a refused disconnect later by itself", async () => {
    const app = await desktop();
    await app.signIn(OLDER);
    app.coach().replying = true;

    await expect(app.disconnect()).resolves.toEqual({
      slot: "intervals-icu",
      status: "refused",
      reason: "runtime-unavailable",
    });
    app.coach().replying = false;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(await app.state()).toEqual(saved("active"));
    expect(app.coach().key).toBe(OLDER);
    expect(app.coach().applied).toEqual([{ intervals: { api_key: OLDER } }]);
  });

  it("connects by itself after a restart of the coach during a reply", async () => {
    const app = await desktop();
    await app.signIn(OLDER);
    await app.restartCoachDuringReply();
    expect(await app.state()).toEqual(saved("failed"));
    expect(app.waits()).toBe(true);

    app.coach().replying = false;
    await app.nextTry();
    await vi.waitFor(() => expect(app.settled).toHaveBeenCalledOnce());
    expect(await app.state()).toEqual(saved("active"));
    expect(app.coach().applied).toEqual([{ intervals: { api_key: OLDER } }]);
  });
});
