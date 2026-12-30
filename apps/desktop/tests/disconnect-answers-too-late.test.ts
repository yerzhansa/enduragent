import { EventEmitter } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectCoachClient, type CoachClient } from "@enduragent/coach-client";
import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import { acceptModelCatalogSnapshot } from "@enduragent/core";
import { BUNDLED_MODEL_CATALOG } from "../../../packages/core/src/model-catalog-seed.js";
import { COACH_RPC_CALL_TIMEOUT_MS } from "../../../packages/coach-client/src/call-timeouts.js";
import { RUNTIME_CONFIGURATION_DEADLINE_MS } from "../../../packages/coach/src/operations.js";
import { pass, useCoachClock } from "../../../packages/coach/tests/helpers/coach-clock.js";
import { serveDesktopChat } from "../../../packages/coach/tests/helpers/desktop-chat-server.js";
import {
  closeCoachesAfterEachTest,
  openCoach,
} from "../../../packages/coach/tests/helpers/refreshing-coach.js";
import {
  createCredentialSettingsController,
  type CredentialSettingsState,
  type CredentialSettingsView,
} from "../../desktop-renderer/src/settings/credential-controller";
import { createCredentialMutationLock } from "../src/main/credential-envelope-lock.js";
import {
  applyExplicitCredentialToRuntime,
  createConnectionRuntimeAuthority,
  createCredentialRuntimeApplication,
} from "../src/main/credential-runtime.js";
import {
  createCredentialVault,
  type CredentialRuntimeState,
  type DesktopCredentialSlot,
} from "../src/main/credential-vault.js";
import { createIntervalsSignInRetry } from "../src/main/intervals-sign-in-retry.js";
import {
  DESKTOP_CREDENTIAL_DELETE_CHANNEL,
  DESKTOP_CREDENTIAL_RETRY_CHANNEL,
  DESKTOP_CREDENTIAL_STATUS_CHANNEL,
  registerOnboardingIpc,
  runtimeConfigurationForCredential,
} from "../src/main/onboarding-ipc.js";
import { createSuccessorCredentialVault } from "../src/main/successor-credential-vault.js";

const TOKEN = "intervals-oauth:synthetic-saved-token";
const NOT_DELETED = "The credential was not deleted. Reconnecting to the coach…";
const REFUSED = "The coach could not stop using this credential safely. It was not deleted.";
const LATER_MS = 60_000;
const CLIENT_GIVES_UP_MS = COACH_RPC_CALL_TIMEOUT_MS.configureRuntime ?? Infinity;

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type Settings = Parameters<typeof createCredentialSettingsController>[0];

const closers: Array<() => Promise<void> | void> = [];

closeCoachesAfterEachTest();
useCoachClock();
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

const encryption = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value).reverse(),
  decryptString: (value: Buffer) => Buffer.from(value).reverse().toString(),
};

function kindOf({ intervals }: ConfigureRuntimeRpcParams): string {
  if (intervals?.clear_credential === true) return "remove the key";
  return intervals?.api_key === TOKEN ? "the saved key" : "other";
}

interface WhenRemoving {
  atDisconnect: () => void;
}

async function startCoach(sent: string[], writeSettings: WhenRemoving) {
  const coach = await openCoach({
    intervalsKey: "",
    persistRuntimeConfig: (_folder, _candidate, request) => {
      if (kindOf(request) !== "remove the key") return;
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
        sent.push(kindOf(request));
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
    selectedLlmProvider: async () => undefined,
  });
  const dropTheConnection = async () => {
    for (const client of open) await client.close();
  };
  return { coach, operations, server, connection, authority, credentials, dropTheConnection };
}

async function connectedApp() {
  const sent: string[] = [];
  const writeSettings: WhenRemoving = { atDisconnect: () => undefined };
  let running = await startCoach(sent, writeSettings);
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
  const revoke = vi.fn(async () => "revoked" as const);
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

  await expect(
    vault.writeCredential({ slot: "intervals-icu", value: TOKEN }),
  ).resolves.toMatchObject({ status: "configured", runtimeReady: true });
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
      press?.onRequestDelete("intervals-icu");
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
      const next = await startCoach(sent, writeSettings);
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
    coachHasTheKey: async () =>
      (await running.operations.getRuntimeConfig({})).intervals.credential_configured,
    savedKey: async () =>
      (await vault.credentialStatuses()).find(({ slot }) => slot === "intervals-icu")?.state,
  };
}

type App = Awaited<ReturnType<typeof connectedApp>>;

async function keyIsRemovedAndTheAnswerWaits(app: App): Promise<() => void> {
  let lane: ReturnType<App["coach"]["holdStoreLane"]> | undefined;
  app.writeSettings.atDisconnect = () => {
    lane = app.coach.holdStoreLane();
  };
  app.pressDisconnect();
  await vi.waitFor(() => expect(lane).toBeDefined());
  return () => lane?.open();
}

async function answersTooLate(app: App): Promise<void> {
  const answer = await keyIsRemovedAndTheAnswerWaits(app);
  await pass(RUNTIME_CONFIGURATION_DEADLINE_MS);
  answer();
}

async function answersAfterTheAppGaveUp(app: App): Promise<void> {
  const answer = await keyIsRemovedAndTheAnswerWaits(app);
  await pass(CLIENT_GIVES_UP_MS + 3_000);
  answer();
}

async function losesItsCaller(app: App): Promise<void> {
  const answer = await keyIsRemovedAndTheAnswerWaits(app);
  await app.dropTheConnection();
  await pass(1_000);
  answer();
}

async function staysDisconnected(app: App): Promise<void> {
  await vi.waitFor(() => expect(app.settings.state().status).not.toBe("deleting"));
  await pass(LATER_MS);
  expect({
    keysSentAfterwards: app.sent.filter((kind) => kind === "the saved key"),
    coachHasTheKey: await app.coachHasTheKey(),
    savedKey: await app.savedKey(),
    newDownloads: app.coach.downloads() - app.downloadsBefore,
  }).toEqual({
    keysSentAfterwards: [],
    coachHasTheKey: false,
    savedKey: "missing",
    newDownloads: 0,
  });
}

async function hasEnded(app: App): Promise<void> {
  await vi.waitFor(() => expect(app.sent).toContain("Disconnect has ended"), { timeout: 10_000 });
  await pass(LATER_MS);
}

async function aRemovalIsNeverUndone(app: App, removed: boolean): Promise<void> {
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

describe("Disconnect of intervals.icu in Settings", { timeout: 30_000 }, () => {
  it("control: removes the key, revokes the access and sends nothing again", async () => {
    const app = await connectedApp();
    await app.settings.activate();
    app.pressDisconnect();
    await staysDisconnected(app);
    expect(app.revoke).toHaveBeenCalledOnce();
    expect(app.settings.state().status).toBe("deleted");
  });

  it("control: a disconnect that removed nothing leaves intervals.icu connected", async () => {
    const app = await connectedApp();
    await app.settings.activate();
    app.writeSettings.atDisconnect = () => {
      throw new Error("synthetic disk is full");
    };
    app.pressDisconnect();
    await vi.waitFor(() => expect(app.shown).toContain(NOT_DELETED));
    await pass(LATER_MS);
    expect(await app.coachHasTheKey()).toBe(true);
    expect(await app.savedKey()).toBe("configured");
    expect(app.revoke).not.toHaveBeenCalled();
  });

  describe.each([
    ["the answer comes after the time limit", answersTooLate],
    ["the answer comes after the app stopped waiting for it", answersAfterTheAppGaveUp],
    ["the connection to the coach is lost", losesItsCaller],
  ] as const)("removed the key, and then %s", (_name, goesWrong) => {
    it("stays disconnected", async () => {
      const app = await connectedApp();
      await app.settings.activate();
      await goesWrong(app);
      await staysDisconnected(app);
    });

    it("does not say that the credential was not deleted", async () => {
      const app = await connectedApp();
      await app.settings.activate();
      await goesWrong(app);
      await vi.waitFor(() => expect(app.settings.state().status).not.toBe("deleting"));
      await pass(LATER_MS);
      expect(app.shown.filter((text) => text.includes("not deleted"))).toEqual([]);
    });

    it("stays disconnected when the coach process starts again and Settings is gone", async () => {
      const app = await connectedApp();
      await app.settings.activate();
      await goesWrong(app);
      app.settings.dispose();
      await vi.waitFor(async () => expect(await app.savedKey()).toBeDefined());
      await app.sendTheSavedKeysAsAfterARestart();
      await staysDisconnected(app);
    });
  });

  describe("waits for its turn at the store before it can remove the key", () => {
    async function waitsForItsTurn() {
      const app = await connectedApp();
      await app.settings.activate();
      const lane = app.coach.holdStoreLane();
      app.pressDisconnect();
      await vi.waitFor(() => expect(app.sent).toContain("remove the key"));
      return { app, lane };
    }

    it.each([
      [24_000, true],
      [RUNTIME_CONFIGURATION_DEADLINE_MS + 1_000, false],
      [CLIENT_GIVES_UP_MS - 250, false],
      [CLIENT_GIVES_UP_MS + 250, false],
      [CLIENT_GIVES_UP_MS + 3_000, false],
      [CLIENT_GIVES_UP_MS + 9_000, false],
      [CLIENT_GIVES_UP_MS + 20_000, false],
    ])("for %i ms: a removal is never undone", async (turnAfterMs, removed) => {
      const { app, lane } = await waitsForItsTurn();
      await pass(turnAfterMs);
      lane.open();
      await aRemovalIsNeverUndone(app, removed);
    });

    it.each([0, 1_000, 9_000, 20_000])(
      "and loses its connection, and gets its turn %i ms later: a removal is never undone",
      async (turnAfterMs) => {
        const { app, lane } = await waitsForItsTurn();
        await app.dropTheConnection();
        await pass(turnAfterMs);
        lane.open();
        await hasEnded(app);
        await aRemovalIsNeverUndone(app, app.sent.includes("the key is removed"));
      },
    );
  });

  it("ends before a new coach process gets the saved keys", async () => {
    const app = await connectedApp();
    await app.settings.activate();
    const answer = await keyIsRemovedAndTheAnswerWaits(app);
    const sentAgain = await app.restartTheCoach();
    answer();
    await sentAgain();
    await hasEnded(app);
    const ended = app.sent.indexOf("Disconnect has ended");
    expect(app.sent.slice(0, ended)).toEqual(["remove the key", "the key is removed"]);
  });

  it("is refused while a reply runs, and the key stays", async () => {
    const app = await connectedApp();
    await app.settings.activate();
    await app.coach.send("a question");
    await app.coach.replyRuns();
    app.pressDisconnect();
    await hasEnded(app);
    expect(app.sent).toEqual(["remove the key", "Disconnect has ended"]);
    expect(app.shown.at(-1)).toBe(REFUSED);
    expect(await app.savedKey()).toBe("configured");
    app.coach.modelAnswer.open();
    await app.coach.replyEnds();
    expect(await app.coachHasTheKey()).toBe(true);
  });
});
