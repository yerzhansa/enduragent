import { EventEmitter } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { afterEach, expect, vi } from "vitest";
import { connectCoachClient, type CoachClient } from "@enduragent/coach-client";
import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import { acceptModelCatalogSnapshot } from "@enduragent/core";
import { BUNDLED_MODEL_CATALOG } from "../../../../packages/core/src/model-catalog-seed.js";
import { pass, useCoachClock } from "../../../../packages/coach/tests/helpers/coach-clock.js";
import { serveDesktopChat } from "../../../../packages/coach/tests/helpers/desktop-chat-server.js";
import {
  closeCoachesAfterEachTest,
  openCoach,
} from "../../../../packages/coach/tests/helpers/refreshing-coach.js";
import {
  createCredentialSettingsController,
  type CredentialSettingsState,
  type CredentialSettingsView,
} from "../../../desktop-renderer/src/settings/credential-controller";
import { createCredentialMutationLock } from "../../src/main/credential-envelope-lock.js";
import {
  applyExplicitCredentialToRuntime,
  createConnectionRuntimeAuthority,
  createCredentialRuntimeApplication,
  readSelectedLlmProvider,
} from "../../src/main/credential-runtime.js";
import {
  createCredentialVault,
  type CredentialRuntimeState,
  type DesktopCredentialSlot,
} from "../../src/main/credential-vault.js";
import { createIntervalsSignInRetry } from "../../src/main/intervals-sign-in-retry.js";
import {
  DESKTOP_CREDENTIAL_DELETE_CHANNEL,
  DESKTOP_CREDENTIAL_RETRY_CHANNEL,
  DESKTOP_CREDENTIAL_STATUS_CHANNEL,
  registerOnboardingIpc,
  runtimeConfigurationForCredential,
} from "../../src/main/onboarding-ipc.js";
import { createSuccessorCredentialVault } from "../../src/main/successor-credential-vault.js";

const LATER_MS = 60_000;

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type Settings = Parameters<typeof createCredentialSettingsController>[0];

const closers: Array<() => Promise<void> | void> = [];

export function closeAppsAfterEachTest(): void {
  closeCoachesAfterEachTest();
  useCoachClock();
  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
  });
}

const encryption = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value).reverse(),
  decryptString: (value: Buffer) => Buffer.from(value).reverse().toString(),
};

export const SAVED_KEYS = {
  "intervals-icu": "intervals-oauth:synthetic-saved-token",
  anthropic: "synthetic-saved-anthropic-key",
} as const;

export type SavedKey = keyof typeof SAVED_KEYS;

export const NEW_KEY = "intervals-oauth:synthetic-new-token";

function kindOf({ intervals, llm }: ConfigureRuntimeRpcParams, slot: SavedKey): string {
  const change = slot === "intervals-icu" ? intervals : llm;
  if (change?.clear_credential === true) return "remove the key";
  return change?.api_key === SAVED_KEYS[slot] ? "the saved key" : "other";
}

interface WhenRemoving {
  atDisconnect: () => void;
}

async function startCoach(slot: SavedKey, sent: string[], writeSettings: WhenRemoving) {
  const coach = await openCoach({
    intervalsKey: "",
    persistRuntimeConfig: (_folder, _candidate, request) => {
      if (kindOf(request, slot) !== "remove the key") return;
      writeSettings.atDisconnect();
      sent.push("the key is removed");
    },
  });
  coach.ownerAnswer.open();
  await coach.refresh();
  const { operations } = coach.coach;
  const server = await serveDesktopChat({
    athleteHome: coach.root,
    operations: {
      ...operations,
      configureRuntime: (request, signal) => {
        sent.push(kindOf(request, slot));
        return operations.configureRuntime(request, signal);
      },
    },
  });
  closers.push(() => server.close());
  const connection = { url: server.url as `ws://127.0.0.1:${number}/rpc`, token: server.token };
  const open = new Set<CoachClient>();
  const authority = createConnectionRuntimeAuthority(
    { ...connection, athleteHome: coach.root },
    async (options) => {
      const client = await connectCoachClient(options);
      open.add(client);
      return client;
    },
  );
  const credentials = createCredentialRuntimeApplication({
    configureRuntime: authority.configureRuntime,
    clearRuntimeCredential: authority.clearCredential,
    selectedLlmProvider: async (storedCredentialSlots) =>
      readSelectedLlmProvider(await authority.getRuntimeConfig(), {
        chatGptProfilePresent: false,
        storedCredentialSlots,
      }),
  });
  const dropTheConnection = async () => {
    for (const client of open) await client.close();
  };
  return { coach, operations, server, connection, authority, credentials, dropTheConnection };
}

export async function appWithASavedKey(slot: SavedKey) {
  const sent: string[] = [];
  const writeSettings: WhenRemoving = { atDisconnect: () => undefined };
  let running = await startCoach(slot, sent, writeSettings);
  const { coach, connection, authority } = running;
  const onReadyCoach = async <T>(
    change: (credentials: typeof running.credentials) => Promise<T>,
  ): Promise<T> => {
    const asked = running;
    const result = await change(asked.credentials);
    if (running !== asked) throw new TypeError("the coach process is another one now");
    return result;
  };
  const serializeCredentialMutation = createCredentialMutationLock();

  const root = join(
    await mkdtemp(join(await realpath(tmpdir()), "disconnect-too-late-")),
    "credentials-v1",
  );
  closers.push(() => rm(join(root, ".."), { recursive: true, force: true }));
  const vault = createCredentialVault({
    root,
    encryption,
    serializeCredentialMutation,
    runtimeState: new Map<DesktopCredentialSlot, CredentialRuntimeState>(),
    applyCredential: (slot, value) =>
      signInRetry.observeFirstSend(slot, () =>
        onReadyCoach((credentials) =>
          applyExplicitCredentialToRuntime(
            credentials,
            runtimeConfigurationForCredential(slot, value),
          ),
        ),
      ),
    reapplyCredential: (slot, value, stored) =>
      signInRetry.observe(slot, value, (approval) =>
        onReadyCoach((credentials) =>
          credentials.reapplyStoredCredential(slot, value, stored, approval),
        ),
      ),
    clearCredential: (slot) => onReadyCoach((credentials) => credentials.clearCredential(slot)),
  });
  const shutdown = new AbortController();
  closers.push(() => shutdown.abort());
  const signInRetry = createIntervalsSignInRetry(
    {
      vault,
      net: { isOnline: () => true },
      powerMonitor: new EventEmitter(),
      check: authority.verifyIntervalsCredential,
    },
    shutdown.signal,
  );

  const catalog = acceptModelCatalogSnapshot(BUNDLED_MODEL_CATALOG);
  if (catalog === undefined) throw new TypeError("bundled catalog is invalid");
  const handlers = new Map<string, Handler>();
  const revoke = vi.fn(async (_key: string) => "revoked" as const);
  const never = vi.fn();
  registerOnboardingIpc({
    ipcMain: {
      handle: (channel: string, handler: Handler) => void handlers.set(channel, handler),
      removeHandler: (channel: string) => void handlers.delete(channel),
    } as unknown as IpcMain,
    dialog: { showOpenDialog: never },
    window: {} as never,
    vault,
    chatGptAuth: {} as never,
    claudeCli: { invalidateProbeCache: () => undefined } as never,
    getRuntimeConfig: () => authority.getRuntimeConfig(),
    modelCatalog: { current: () => ({ ...catalog, origin: "bundled" }) as never },
    applyExistingLlmSelection: async () => false,
    isTrusted: () => true,
    signInWaitsForReply: () => signInRetry.waitsForReply(),
    checkIntervalsCredentialOwner: async () => "matched",
    credentialRecoveryStatus: async () => ({ state: "ready", unverifiedEnvelopes: 0 }),
    retryCredentialRecovery: async () => ({ state: "ready", unverifiedEnvelopes: 0 }),
    resetAllCredentials: async () => ({ status: "refused", reason: "storage-failed" }),
    findUnusableKeyFolder: async () => null,
    revokeIntervalsAccess: revoke,
    openRouter: { ports: {}, clipboard: {}, readStoredKey: never } as never,
    openRouterFreeRoute: { store: {}, applyRoute: never } as never,
  });
  const invoke = async <T>(channel: string, ...args: unknown[]): Promise<T> => {
    const handler = handlers.get(channel);
    if (handler === undefined) throw new Error(`no handler for ${channel}`);
    return (await handler({ sender: {} } as IpcMainInvokeEvent, ...args)) as T;
  };

  await expect(vault.writeCredential({ slot, value: SAVED_KEYS[slot] })).resolves.toMatchObject({
    status: "configured",
    runtimeReady: true,
  });
  if (slot === "intervals-icu")
    await vi.waitFor(() => expect(coach.downloadLog.at(-1)?.end).toBe("done"));
  sent.length = 0;

  const windowClient = await connectCoachClient({ ...connection, expectedAthleteHome: coach.root });
  closers.push(() => windowClient.close());
  const shown: string[] = [];
  let press: Parameters<CredentialSettingsView["bind"]>[0] | undefined;
  const settings = createCredentialSettingsController({
    clients: {
      getClient: async () => windowClient,
      reconnect: async () => windowClient,
      onConnectionOpen: () => () => undefined,
      close: async () => undefined,
    } as Settings["clients"],
    loadStatuses: () => invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL),
    loadChatGptStatus: async () => ({ state: "absent", runtimeReady: false }),
    retryFailedCredentials: () => invoke(DESKTOP_CREDENTIAL_RETRY_CHANNEL),
    deleteCredential: async (input) => {
      try {
        return await invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, input);
      } finally {
        sent.push("Disconnect has ended");
      }
    },
    beginMutation: () => () => undefined,
    view: {
      bind: (handlersOfTheView) => void (press = handlersOfTheView),
      render: (state: CredentialSettingsState) => {
        const text = "announcement" in state ? state.announcement : "";
        if (text !== "" && text !== shown.at(-1)) shown.push(text);
      },
      dispose: () => undefined,
    },
  });
  closers.push(() => settings.dispose());

  return {
    coach,
    sent,
    shown,
    revoke,
    settings,
    writeSettings,
    downloadsBefore: coach.downloads(),
    pressDisconnect: () => {
      press?.onRequestDelete(slot);
      press?.onConfirmDelete();
    },
    dropTheConnection: running.dropTheConnection,
    sendTheSavedKeysAsAfterARestart: () =>
      createSuccessorCredentialVault({
        root,
        encryption,
        serializeCredentialMutation,
        credentials: running.credentials,
        signInRetry,
      }).reapplyConfigured(),
    restartTheCoach: async () => {
      const next = await startCoach(slot, sent, writeSettings);
      const sentAgain = createSuccessorCredentialVault({
        root,
        encryption,
        serializeCredentialMutation,
        credentials: next.credentials,
        signInRetry,
      }).reapplyConfigured();
      await pass(10_000);
      const closed = running.server.close();
      running = next;
      return async () => {
        await closed;
        await sentAgain;
      };
    },
    coachHasTheKey: async () => {
      const { intervals, llm } = await running.operations.getRuntimeConfig({});
      return (slot === "intervals-icu" ? intervals : llm).credential_configured;
    },
    saveANewKey: () => vault.writeCredential({ slot, value: NEW_KEY }),
    savedValue: () => vault.readCredential(slot),
    savedKey: async () =>
      (await vault.credentialStatuses()).find((saved) => saved.slot === slot)?.state,
  };
}

export type AppWithASavedKey = Awaited<ReturnType<typeof appWithASavedKey>>;

export async function hasEnded(app: AppWithASavedKey): Promise<void> {
  await vi.waitFor(() => expect(app.sent).toContain("Disconnect has ended"), { timeout: 10_000 });
  await pass(LATER_MS);
}

export async function aRemovalIsNeverUndone(
  app: AppWithASavedKey,
  removed: boolean,
): Promise<void> {
  await hasEnded(app);
  expect({
    removed: app.sent.includes("the key is removed"),
    coachHasTheKey: await app.coachHasTheKey(),
    savedKey: await app.savedKey(),
  }).toEqual({
    removed,
    coachHasTheKey: !removed,
    savedKey: removed ? "missing" : "configured",
  });
}
