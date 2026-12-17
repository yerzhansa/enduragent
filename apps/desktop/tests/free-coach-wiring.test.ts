import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCredentialRuntimeApplication,
  readSelectedLlmProvider,
} from "../src/main/credential-runtime.js";
import { CREDENTIAL_DIRECTORY_NAME, createCredentialVault } from "../src/main/credential-vault.js";
import {
  FREE_COACH_OFFERED_CHANNEL,
  FREE_COACH_SIGN_OUT_CHANNEL,
} from "../src/main/free-coach/channels.js";
import { createFreeCoachErasePending } from "../src/main/free-coach/erase-pending.js";
import { freeCoachWiring, type FreeCoachBinding } from "../src/main/free-coach/wiring.js";
import { runtimeConfigurationForCredential } from "../src/main/onboarding-ipc.js";
import {
  FREE_KEY,
  OLD_FREE_KEY,
  fakeDaemon,
  filesHolding,
  sealedEncryption,
  type FakeDaemon,
} from "./helpers/free-coach-main.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const ACCEPTANCE_GATE = {
  app: { isPackaged: false },
  hidden: true,
  clientId: null,
  environment: {
    ENDURAGENT_ACCEPTANCE_CREDITS_ENDPOINT: "http://127.0.0.1:9",
    ENDURAGENT_ACCEPTANCE_GOOGLE_CLIENT_ID: "synthetic-client.apps.example.com",
    ENDURAGENT_ACCEPTANCE_FREE_COACH_OPENROUTER: "http://127.0.0.1:41002/api/v1",
  },
};

async function wired(gate = ACCEPTANCE_GATE) {
  const root = await mkdtemp(join(tmpdir(), "enduragent-free-coach-wiring-"));
  roots.push(root);
  const daemon = fakeDaemon({ provider: "enduragent-free", key: FREE_KEY });
  let lifecycle: { status: string; generation: number } = { status: "ready", generation: 1 };
  let binding: FreeCoachBinding | undefined;
  const freeCoach = freeCoachWiring(gate, () => binding, root, daemon.connect as never);
  const authority = freeCoach.runtimeAuthority({
    url: "ws://127.0.0.1:45902/rpc",
    token: "x".repeat(43),
    athleteHome: root,
  });
  const credentials = createCredentialRuntimeApplication({
    configureRuntime: authority.configureRuntime,
    clearRuntimeCredential: authority.clearCredential,
    selectedLlmProvider: async () => "enduragent-free",
  });
  binding = { authority, credentials };
  const vault = createCredentialVault({
    root: join(root, CREDENTIAL_DIRECTORY_NAME),
    encryption: sealedEncryption(),
    applyCredential: async () => undefined,
    clearCredential: credentials.clearCredential,
  });
  const handlers = new Map<string, Handler>();
  const window = { id: "synthetic-window" };
  const recorded: unknown[] = [];
  const install = () =>
    freeCoach.install({
      ipcMain: {
        handle: (channel: string, handler: Handler) => {
          handlers.set(channel, handler);
        },
        removeHandler: (channel: string) => {
          handlers.delete(channel);
        },
      },
      vault,
      desktopUsage: { record: (event) => recorded.push(event) },
      currentWindow: () => window as never,
      lifecycle: { snapshot: () => lifecycle as never },
      isTrusted: (_event, current) => current === (window as never),
    });
  return {
    root,
    daemon,
    freeCoach,
    authority,
    credentials,
    vault,
    handlers,
    install,
    setLifecycle(next: { status: string; generation: number }) {
      lifecycle = next;
    },
  };
}

async function startedProcess(root: string, daemon: FakeDaemon) {
  let binding: FreeCoachBinding | undefined;
  const freeCoach = freeCoachWiring(ACCEPTANCE_GATE, () => binding, root, daemon.connect as never);
  const authority = freeCoach.runtimeAuthority({
    url: "ws://127.0.0.1:45902/rpc",
    token: "x".repeat(43),
    athleteHome: root,
  });
  const credentials = createCredentialRuntimeApplication({
    configureRuntime: authority.configureRuntime,
    clearRuntimeCredential: authority.clearCredential,
    selectedLlmProvider: async (storedCredentialSlots) =>
      readSelectedLlmProvider(await authority.getRuntimeConfig(), {
        chatGptProfilePresent: false,
        storedCredentialSlots,
      }),
  });
  binding = { authority, credentials };
  const vault = createCredentialVault({
    root: join(root, CREDENTIAL_DIRECTORY_NAME),
    encryption: sealedEncryption(),
    applyCredential: (slot, value, selection, catalogSnapshot) =>
      credentials.applyExplicit(
        runtimeConfigurationForCredential(slot, value, selection, catalogSnapshot),
      ),
    reapplyCredential: credentials.reapplyStoredCredential,
    clearCredential: credentials.clearCredential,
  });
  return { freeCoach, vault };
}

async function relaunchedWithStoredKey(eraseStep: "remove-key" | null) {
  const root = await mkdtemp(join(tmpdir(), "enduragent-free-coach-startup-"));
  roots.push(root);
  const daemon = fakeDaemon({ provider: "enduragent-free" });
  const before = await startedProcess(root, daemon);
  await before.vault.writeCredential({ slot: "enduragent-free", value: OLD_FREE_KEY });
  if (eraseStep !== null) await createFreeCoachErasePending(root).save(eraseStep);
  daemon.state.key = "";
  daemon.configures.length = 0;
  return { root, daemon, ...(await startedProcess(root, daemon)) };
}

describe("the Free Coach startup", () => {
  it("removes an erased account's key before the stored keys are applied again", async () => {
    const subject = await relaunchedWithStoredKey("remove-key");

    await subject.freeCoach.prepareStartup(subject.vault);

    expect(subject.daemon.configures).not.toContainEqual(
      expect.objectContaining({ llm: expect.objectContaining({ api_key: OLD_FREE_KEY }) }),
    );
    expect(subject.daemon.state.key).toBe("");
    expect(await filesHolding(subject.root, OLD_FREE_KEY)).toEqual([]);
    expect(
      (await subject.vault.credentialStatuses()).find((slot) => slot.slot === "enduragent-free")
        ?.state,
    ).toBe("missing");
  });

  it("applies the stored keys again when no erase is pending", async () => {
    const subject = await relaunchedWithStoredKey(null);

    await subject.freeCoach.prepareStartup(subject.vault);

    expect(subject.daemon.state).toMatchObject({ provider: "enduragent-free", key: OLD_FREE_KEY });
    expect(await subject.vault.readCredential("enduragent-free")).toBe(OLD_FREE_KEY);
  });
});

describe("the Free Coach wiring", () => {
  it("routes every Free Coach apply to the configured OpenRouter base URL", async () => {
    const subject = await wired();

    await subject.credentials.applyExplicit({
      llm: { provider: "enduragent-free", model: "synthetic/free-model" },
    });

    expect(subject.daemon.configures).toEqual([
      {
        llm: {
          provider: "enduragent-free",
          model: "synthetic/free-model",
          base_url: "http://127.0.0.1:41002/api/v1",
        },
      },
    ]);
  });

  it("does nothing on a switch or a lost key before it is installed", async () => {
    const subject = await wired();

    await subject.credentials.applyExplicit({ llm: { provider: "openrouter", api_key: FREE_KEY } });
    subject.freeCoach.keyLost();
    await Promise.resolve();

    expect(subject.daemon.events).toEqual([]);
  });

  it("answers IPC once installed and holds a lost-key report until the runtime is ready", async () => {
    const subject = await wired();
    subject.install();

    const offered = subject.handlers.get(FREE_COACH_OFFERED_CHANNEL);
    expect(offered?.({} as IpcMainInvokeEvent)).toBe(true);
    expect(subject.handlers.has(FREE_COACH_SIGN_OUT_CHANNEL)).toBe(true);

    subject.freeCoach.keyLost();
    await expect.poll(() => subject.daemon.events).toEqual([{ kind: "key-lost" }]);

    subject.setLifecycle({ status: "recovering", generation: 1 });
    await subject.credentials.applyExplicit({ llm: { provider: "openrouter", api_key: FREE_KEY } });
    subject.freeCoach.keyLost();
    await new Promise((resolve) => setImmediate(resolve));
    expect(subject.daemon.events).toEqual([{ kind: "key-lost" }]);

    subject.setLifecycle({ status: "ready", generation: 2 });
    await expect
      .poll(() => subject.daemon.events, { timeout: 2_000 })
      .toEqual([{ kind: "key-lost" }, { kind: "key-lost" }]);
  });

  it("does not offer Free Coach in a packaged build with no client ID", async () => {
    const subject = await wired({
      app: { isPackaged: true },
      hidden: false,
      clientId: null,
      environment: ACCEPTANCE_GATE.environment,
    });
    subject.install();

    expect(subject.handlers.get(FREE_COACH_OFFERED_CHANNEL)?.({} as IpcMainInvokeEvent)).toBe(
      false,
    );
  });
});
