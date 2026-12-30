import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { BUNDLED_MODEL_CATALOG } from "../../../packages/core/src/model-catalog-seed.js";
import type { CredentialVault } from "../src/main/credential-vault.js";
import {
  FREE_COACH_CANCEL_CHANNEL,
  FREE_COACH_CATALOG_CHANNEL,
  FREE_COACH_DELETE_CHANNEL,
  FREE_COACH_OFFERED_CHANNEL,
  FREE_COACH_REOPEN_CHANNEL,
  FREE_COACH_SIGN_IN_CHANNEL,
  FREE_COACH_SIGN_OUT_CHANNEL,
} from "../src/main/free-coach/channels.js";
import type { FreeCoachFlows } from "../src/main/free-coach/flows.js";
import { installFreeCoachIpc } from "../src/main/free-coach/ipc.js";
import {
  DESKTOP_CREDENTIAL_DELETE_CHANNEL,
  DESKTOP_CREDENTIAL_WRITE_CHANNEL,
  DESKTOP_LLM_SELECTION_APPLY_CHANNEL,
  registerOnboardingIpc,
} from "../src/main/onboarding-ipc.js";
import { createFreeCoachBridge } from "../src/preload/free-coach-bridge.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const TRUSTED = { trusted: true } as unknown as IpcMainInvokeEvent;
const UNTRUSTED = { trusted: false } as unknown as IpcMainInvokeEvent;
const CHANNELS = [
  FREE_COACH_OFFERED_CHANNEL,
  FREE_COACH_SIGN_IN_CHANNEL,
  FREE_COACH_CANCEL_CHANNEL,
  FREE_COACH_REOPEN_CHANNEL,
  FREE_COACH_SIGN_OUT_CHANNEL,
  FREE_COACH_DELETE_CHANNEL,
  FREE_COACH_CATALOG_CHANNEL,
];

function ipcMainFake() {
  const handlers = new Map<string, Handler>();
  return {
    handlers,
    ipcMain: {
      handle: (channel: string, handler: Handler) => {
        handlers.set(channel, handler);
      },
      removeHandler: (channel: string) => {
        handlers.delete(channel);
      },
    },
    invoke: (channel: string, event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const handler = handlers.get(channel);
      if (handler === undefined) throw new Error(`no handler for ${channel}`);
      return Promise.resolve().then(() => handler(event, ...args));
    },
  };
}

function fakeFlows(): FreeCoachFlows {
  return {
    offered: vi.fn(() => true),
    signIn: vi.fn(async () => ({ status: "granted" as const })),
    cancel: vi.fn(() => true),
    reopen: vi.fn(async () => true),
    signOut: vi.fn(async () => ({ status: "signed-out" as const })),
    deleteAccount: vi.fn(async () => ({ status: "erased" as const })),
    readCatalog: vi.fn(async () => true),
    launch: vi.fn(async () => undefined),
  };
}

function freeCoachIpc() {
  const fake = ipcMainFake();
  const flows = fakeFlows();
  const dispose = installFreeCoachIpc({
    ipcMain: fake.ipcMain,
    isTrusted: (event) => event === TRUSTED,
    flows,
  });
  return { ...fake, flows, dispose };
}

function vaultFake(): CredentialVault {
  const refuse = () => {
    throw new Error("the vault must not be called");
  };
  return {
    writeCredential: vi.fn(refuse),
    runExclusiveMutation: vi.fn(refuse),
    applyLlmSelection: vi.fn(refuse),
    credentialStatuses: vi.fn(refuse),
    deleteCredential: vi.fn(refuse),
    reapplyConfigured: vi.fn(refuse),
    retryFailed: vi.fn(refuse),
    forgetStorageStateAfterReset: vi.fn(refuse),
  };
}

function onboardingIpc() {
  const fake = ipcMainFake();
  const vault = vaultFake();
  const applyExistingLlmSelection = vi.fn(async () => true);
  registerOnboardingIpc({
    ipcMain: fake.ipcMain as never,
    dialog: { showOpenDialog: vi.fn() },
    window: {} as never,
    vault,
    chatGptAuth: {} as never,
    claudeCli: { invalidateProbeCache: vi.fn() } as never,
    getRuntimeConfig: vi.fn(async () => {
      throw new Error("not needed");
    }),
    modelCatalog: { current: vi.fn() },
    applyExistingLlmSelection,
    isTrusted: (event) => event === TRUSTED,
    signInWaitsForReply: () => false,
    checkIntervalsCredentialOwner: vi.fn(),
    credentialRecoveryStatus: vi.fn(),
    retryCredentialRecovery: vi.fn(),
    findUnusableKeyFolder: async () => null,
    resetAllCredentials: vi.fn(),
    revokeIntervalsAccess: vi.fn(),
    openRouter: {
      ports: {} as never,
      clipboard: {} as never,
      readStoredKey: vi.fn(),
    },
    openRouterFreeRoute: { store: {} as never, applyRoute: vi.fn() },
  });
  return { ...fake, vault, applyExistingLlmSelection };
}

describe("Free Coach IPC", () => {
  it("answers each channel for the trusted window", async () => {
    const subject = freeCoachIpc();

    await expect(subject.invoke(FREE_COACH_OFFERED_CHANNEL, TRUSTED)).resolves.toBe(true);
    await expect(subject.invoke(FREE_COACH_SIGN_IN_CHANNEL, TRUSTED)).resolves.toEqual({
      status: "granted",
    });
    await expect(subject.invoke(FREE_COACH_CANCEL_CHANNEL, TRUSTED)).resolves.toBe(true);
    await expect(subject.invoke(FREE_COACH_REOPEN_CHANNEL, TRUSTED)).resolves.toBe(true);
    await expect(subject.invoke(FREE_COACH_SIGN_OUT_CHANNEL, TRUSTED)).resolves.toEqual({
      status: "signed-out",
    });
    await expect(subject.invoke(FREE_COACH_DELETE_CHANNEL, TRUSTED)).resolves.toEqual({
      status: "erased",
    });
    await expect(subject.invoke(FREE_COACH_CATALOG_CHANNEL, TRUSTED)).resolves.toBe(true);
  });

  it.each(CHANNELS)("%s refuses an untrusted sender and any argument", async (channel) => {
    const subject = freeCoachIpc();

    await expect(subject.invoke(channel, UNTRUSTED)).rejects.toThrow();
    await expect(subject.invoke(channel, TRUSTED, "extra")).rejects.toThrow();
    for (const call of Object.values(subject.flows)) expect(call).not.toHaveBeenCalled();
  });

  it("removes every channel when disposed", () => {
    const subject = freeCoachIpc();

    subject.dispose();

    expect([...subject.handlers.keys()]).toEqual([]);
  });

  it("refuses the Free Coach slot on the generic credential channels without calling the vault", async () => {
    const subject = onboardingIpc();

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, TRUSTED, {
        slot: "enduragent-free",
        value: `sk-or-v1-${"0".repeat(64)}`,
      }),
    ).resolves.toEqual({ slot: "enduragent-free", status: "refused", reason: "invalid-input" });
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, TRUSTED, { credential: "enduragent-free" }),
    ).resolves.toEqual({
      credential: "enduragent-free",
      status: "refused",
      reason: "invalid-input",
    });
    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, TRUSTED, {
        catalogRevision: BUNDLED_MODEL_CATALOG.revision,
        provider: "enduragent-free",
        model: "synthetic/free-model",
        endpoint: { mode: "automatic" },
      }),
    ).resolves.toEqual({ status: "refused", reason: "invalid-input" });

    for (const call of Object.values(subject.vault)) expect(call).not.toHaveBeenCalled();
    expect(subject.applyExistingLlmSelection).not.toHaveBeenCalled();
  });
});

describe("the Free Coach preload bridge", () => {
  function bridge(answer: unknown) {
    const invoke = vi.fn(async (_channel: string, ..._args: unknown[]) => answer);
    return { invoke, api: createFreeCoachBridge({ invoke } as never) };
  }

  it("calls each channel with no arguments and passes the parsed answer", async () => {
    const signIn = bridge({ status: "noCreditsKept" });
    await expect(signIn.api.freeCoachSignIn()).resolves.toEqual({ status: "noCreditsKept" });
    expect(signIn.invoke).toHaveBeenCalledWith(FREE_COACH_SIGN_IN_CHANNEL);
    await expect(
      bridge({ status: "refused", reason: "busy" }).api.freeCoachDelete(),
    ).resolves.toEqual({ status: "refused", reason: "busy" });
    await expect(bridge({ status: "signed-out" }).api.freeCoachSignOut()).resolves.toEqual({
      status: "signed-out",
    });
    await expect(bridge(false).api.freeCoachOffered()).resolves.toBe(false);
    await expect(bridge(true).api.freeCoachCancel()).resolves.toBe(true);
    const reopen = bridge(false);
    await expect(reopen.api.freeCoachReopen()).resolves.toBe(false);
    expect(reopen.invoke).toHaveBeenCalledWith(FREE_COACH_REOPEN_CHANNEL);
    await expect(bridge(true).api.freeCoachReadCatalog()).resolves.toBe(true);
  });

  it("refuses arguments and answers it does not know", async () => {
    await expect(bridge(true).api.freeCoachOffered("extra")).rejects.toThrow();
    await expect(bridge({ status: "granted", key: "x" }).api.freeCoachSignIn()).rejects.toThrow();
    await expect(bridge({ status: "deleted" }).api.freeCoachDelete()).rejects.toThrow();
    await expect(bridge("yes").api.freeCoachCancel()).rejects.toThrow();
    await expect(bridge({ status: "reopened" }).api.freeCoachReopen()).rejects.toThrow();
  });
});
