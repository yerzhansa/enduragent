import { EventEmitter } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConfigureRuntimeRpcParams,
  IntervalsCredentialVerificationRefusalReason,
  VerifyIntervalsCredentialRpcResult,
} from "@enduragent/coach-contract";
import {
  applyExplicitCredentialToRuntime,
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
  savedAthleteIdWorks = true;
  checkRefuses: IntervalsCredentialVerificationRefusalReason | undefined;
  whenChecked = (): void => undefined;
  losesNextSend = false;
  readonly checked: string[] = [];
  readonly applied: ConfigureRuntimeRpcParams[] = [];
  private approved: { readonly key: string; readonly approval: string } | undefined;

  async check(key: string): Promise<VerifyIntervalsCredentialRpcResult> {
    this.checked.push(key);
    this.whenChecked();
    if (this.checkRefuses !== undefined) return { reason: this.checkRefuses };
    const approval = this.checked.length.toString(16).padStart(64, "0");
    this.approved = { key, approval };
    return { approval };
  }

  async configure(request: ConfigureRuntimeRpcParams): Promise<void> {
    if (this.losesNextSend) {
      this.losesNextSend = false;
      throw new TypeError("synthetic lost connection");
    }
    const next = request.intervals?.clear_credential ? "" : (request.intervals?.api_key ?? "");
    if (this.replying && next === "" && this.key === "") {
      throw new CredentialRuntimeRefusal("credential-required");
    }
    if (this.replying) throw new CredentialRuntimeRefusal("busy-replying");
    if (next !== "" && !this.savedAthleteIdWorks) {
      const approval = request.intervals?.verification_approval;
      if (approval === undefined || approval !== this.approved?.approval) {
        throw new CredentialRuntimeRefusal("ownership-unavailable");
      }
      if (next !== this.approved.key) throw new Error("an approval was used for another key");
      this.savedAthleteIdWorks = true;
    }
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
    applyCredential: (slot, value, _selection, _catalog, approval) =>
      signInRetry.observeFirstSend(slot, () =>
        applyExplicitCredentialToRuntime(
          runtime,
          runtimeConfigurationForCredential(slot, value),
          approval,
        ),
      ),
    reapplyCredential: (slot, value, stored) =>
      signInRetry.observe(slot, value, (approval) =>
        runtime.reapplyStoredCredential(slot, value, stored, approval),
      ),
    clearCredential: (slot) => runtime.clearCredential(slot),
  });
  const settled = vi.fn();
  const signInRetry = createIntervalsSignInRetry(
    {
      vault,
      net: { isOnline: () => true },
      powerMonitor: new EventEmitter(),
      check: (value) => coach.check(value),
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
    signInChecked: async (value: string) => {
      const answer = await coach.check(value);
      if (!("approval" in answer)) throw new Error("the check of a new sign-in must work");
      return vault.writeCredential(
        { slot: "intervals-icu", value },
        { rollbackOnRuntimeRefusal: true, verificationApproval: answer.approval },
      );
    },
    disconnect: () => vault.deleteCredential("intervals-icu"),
    restartCoach: async () => {
      coach = new Coach();
      runtime = coach.runtime();
    },
    restartCoachDuringReply: async () => {
      const next = new Coach();
      next.replying = true;
      next.savedAthleteIdWorks = coach.savedAthleteIdWorks;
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
    nextTry: async (after = 5_000) => {
      await vi.advanceTimersByTimeAsync(after);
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

  it("tells the window when another part of the app sends it and it works", async () => {
    const app = await desktop();
    app.coach().replying = true;
    await app.signIn(NEWER);
    app.coach().replying = false;
    const read = vi.fn();
    app.settled.mockImplementation(() => void app.state().then(read));

    await app.vault.retryFailed();
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect(read).toHaveBeenCalledWith(saved("active"));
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

  describe("when intervals.icu refuses the saved athlete ID", () => {
    const MINUTE = 60_000;

    async function signInDuringReply() {
      const app = await desktop();
      app.coach().savedAthleteIdWorks = false;
      app.coach().replying = true;
      await expect(app.signInChecked(NEWER)).resolves.toMatchObject({
        status: "configured",
        runtimeReady: false,
      });
      return app;
    }

    it("connects by itself when the reply has ended", async () => {
      const app = await signInDuringReply();
      await app.nextTry();
      expect(app.coach().checked, "no check while the reply runs").toEqual([NEWER]);

      app.coach().replying = false;
      await app.nextTry();
      await vi.waitFor(() => expect(app.settled).toHaveBeenCalledOnce());
      expect(await app.state()).toEqual(saved("active"));
      expect(app.coach().key).toBe(NEWER);
      expect(app.coach().checked).toEqual([NEWER, NEWER]);
    });

    it("connects by itself after a reply of more than 10 minutes", async () => {
      const app = await signInDuringReply();
      for (let tries = 0; tries < 121; tries += 1) await app.nextTry();
      expect(app.waits()).toBe(false);

      app.coach().replying = false;
      await app.nextTry(MINUTE);
      expect(await app.state()).toEqual(saved("active"));
      expect(app.coach().key).toBe(NEWER);
    });

    it("connects by itself after a restart of the coach during the reply", async () => {
      const app = await signInDuringReply();
      await app.restartCoachDuringReply();

      app.coach().replying = false;
      await app.nextTry();
      expect(await app.state()).toEqual(saved("active"));
      expect(app.coach().key).toBe(NEWER);
    });

    it("connects after the next reply when that one starts during the check", async () => {
      const app = await signInDuringReply();
      app.coach().replying = false;
      app.coach().whenChecked = () => (app.coach().replying = true);
      await app.nextTry();
      expect(app.waits()).toBe(true);
      expect(app.settled).not.toHaveBeenCalled();

      app.coach().replying = false;
      app.coach().whenChecked = () => undefined;
      await app.nextTry();
      expect(await app.state()).toEqual(saved("active"));
      expect(app.coach().key).toBe(NEWER);
    });

    it.each([
      [
        "intervals.icu did not answer",
        (coach: Coach) => (coach.checkRefuses = "validation-unavailable"),
      ],
      [
        "a network sign-in page answered instead of",
        (coach: Coach) => (coach.checkRefuses = "malformed-athlete-response"),
      ],
      [
        "intervals.icu was too slow to answer",
        (coach: Coach) => (coach.checkRefuses = "validation-timeout"),
      ],
      [
        "the coach could not read its saved data for",
        (coach: Coach) => (coach.checkRefuses = "store-unavailable"),
      ],
      ["the coach stopped", (coach: Coach) => (coach.checkRefuses = "validation-aborted")],
      [
        "the coach did not answer",
        (coach: Coach) => {
          coach.whenChecked = () => {
            throw new Error("synthetic lost connection");
          };
        },
      ],
    ])("checks the key again later when %s the check", async (_name, breakCheck) => {
      const app = await signInDuringReply();
      app.coach().replying = false;
      breakCheck(app.coach());
      await app.nextTry();
      expect(await app.state()).toEqual(saved("failed"));
      expect(app.waits()).toBe(false);

      app.coach().checkRefuses = undefined;
      app.coach().whenChecked = () => undefined;
      await app.nextTry(15_000);
      expect(await app.state()).toEqual(saved("active"));
      expect(app.coach().key).toBe(NEWER);
    });

    it("checks the key again later when the send with the new approval got lost", async () => {
      const app = await signInDuringReply();
      app.coach().replying = false;
      app.coach().whenChecked = () => {
        app.coach().losesNextSend = true;
        app.coach().whenChecked = () => undefined;
      };
      await app.nextTry();
      expect(await app.state()).toEqual(saved("failed"));
      expect(app.coach().applied).toEqual([]);

      await app.nextTry(15_000);
      expect(await app.state()).toEqual(saved("active"));
      expect(app.coach().key).toBe(NEWER);
    });

    it.each(["training-account-mismatch", "credential-rejected", "owner-unresolved"] as const)(
      "never connects after the check says %s, and does not check again",
      async (reason) => {
        const app = await signInDuringReply();
        app.coach().replying = false;
        app.coach().checkRefuses = reason;
        await app.nextTry();
        for (let tries = 0; tries < 5; tries += 1) await app.nextTry(15 * MINUTE);

        expect(await app.state()).toEqual(saved("failed"));
        expect(app.coach().applied).toEqual([]);
        expect(app.coach().checked).toEqual([NEWER, NEWER]);
      },
    );

    it("does not check a saved sign-in that never met a reply", async () => {
      const app = await desktop();
      await app.signIn(OLDER);
      await app.restartCoach();
      app.coach().savedAthleteIdWorks = false;
      await app.vault.reapplyConfigured();
      for (let tries = 0; tries < 5; tries += 1) await app.nextTry(15 * MINUTE);

      expect(await app.state()).toEqual(saved("failed"));
      expect(app.coach().checked).toEqual([]);
    });
  });

  it("is not checked again when the saved athlete ID works", async () => {
    const app = await desktop();
    app.coach().replying = true;
    await app.signInChecked(NEWER);
    app.coach().replying = false;
    await app.nextTry();

    expect(await app.state()).toEqual(saved("active"));
    expect(app.coach().checked).toEqual([NEWER]);
  });
});
