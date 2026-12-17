import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ConfigureRuntimeRpcParams,
  ConfigureRuntimeRpcRefusalReason,
  FreeCoachCatalogAnswer,
  FreeCoachCreditsErrorCode,
  FreeCoachEraseAnswer,
  FreeCoachGrantAnswer,
  FreeCoachMainEvent,
  LlmProvider,
  RuntimeConfigSnapshot,
} from "@enduragent/coach-contract";
import type {
  FreeCoachCreditsClient,
  FreeCoachCreditsResult,
  FreeCoachEraseInput,
  FreeCoachGoogleCode,
} from "@enduragent/core";
import {
  createCredentialRuntimeApplication,
  readSelectedLlmProvider,
} from "../../src/main/credential-runtime.js";
import {
  CREDENTIAL_DIRECTORY_NAME,
  createCredentialVault,
  type CredentialEncryptionPort,
  type ReadableCredentialVault,
} from "../../src/main/credential-vault.js";
import type { FreeCoachLinkResult } from "../../src/main/free-coach/coach-link.js";
import type { FreeCoachEndpoints } from "../../src/main/free-coach/endpoints.js";
import {
  createFreeCoachErasePending,
  prepareFreeCoachStartup,
  type FreeCoachErasePending,
} from "../../src/main/free-coach/erase-pending.js";
import { createFreeCoachFlows } from "../../src/main/free-coach/flows.js";
import type { GoogleSignIn } from "../../src/main/free-coach/google-sign-in.js";
import type { FreeCoachRuntimePort } from "../../src/main/free-coach/runtime-port.js";
import { createFreeCoachSwitchCommit } from "../../src/main/free-coach/switch-commit.js";
import { freeCoachRuntimeAuthority } from "../../src/main/free-coach/wiring.js";
import type { DesktopMainUsageEvent } from "../../src/main/desktop-usage.js";
import { runtimeConfigurationForCredential } from "../../src/main/onboarding-ipc.js";
import { testClock, type TestClock } from "./free-coach-test-clock.js";

export const FREE_KEY = `sk-or-v1-${"0".repeat(64)}`;
export const OLD_FREE_KEY = `sk-or-v1-${"1".repeat(64)}`;
export const OPENROUTER_KEY = `sk-or-v1-${"2".repeat(64)}`;
export const MODEL_A = "synthetic/free-model-a";
export const MODEL_B = "synthetic/free-model-b";
export const FAKE_OPENROUTER = "http://127.0.0.1:41002/api/v1";

export const PRODUCTION_ENDPOINTS: FreeCoachEndpoints = {
  googleClientId: "synthetic-client.apps.example.com",
  creditsOrigin: "https://credits.enduragent.icu",
  catalogCreditsOrigin: null,
  openRouterBaseUrl: null,
  authorizeLog: null,
};

export const ACCEPTANCE_ENDPOINTS: FreeCoachEndpoints = {
  googleClientId: "synthetic-client.apps.example.com",
  creditsOrigin: "http://127.0.0.1:41001",
  catalogCreditsOrigin: "http://127.0.0.1:41001",
  openRouterBaseUrl: FAKE_OPENROUTER,
  authorizeLog: null,
};

type Answer<T> = FreeCoachCreditsResult<T>;

export function granted(
  status: "granted" | "rotated",
  remainingCredits: number,
  model = MODEL_A,
): Answer<FreeCoachGrantAnswer> {
  return {
    ok: true,
    answer: { status, key: FREE_KEY, model, creditsPerUsd: 7, remainingCredits },
  };
}

export function noCredits(model = MODEL_A): Answer<FreeCoachGrantAnswer> {
  return { ok: true, answer: { status: "noCredits", model, remainingCredits: 0 } };
}

export function creditsError<T>(code: FreeCoachCreditsErrorCode): Answer<T> {
  return { ok: false, failure: { kind: "error", code } };
}

export const OFFLINE = { ok: false, failure: { kind: "unreachable" } } as const;
export const ERASED: Answer<FreeCoachEraseAnswer> = { ok: true, answer: { status: "erased" } };
export const CATALOG = (model = MODEL_B): Answer<FreeCoachCatalogAnswer> => ({
  ok: true,
  answer: { model, creditsPerUsd: 7, starterCredits: 13, freeGrants: "open" },
});

export interface CreditsCall {
  readonly route: "catalog" | "grant" | "erase";
  readonly body?: FreeCoachGoogleCode | FreeCoachEraseInput;
}

export function fakeCredits() {
  const calls: CreditsCall[] = [];
  const grants: Answer<FreeCoachGrantAnswer>[] = [];
  const erases: Answer<FreeCoachEraseAnswer>[] = [];
  const catalogs: Answer<FreeCoachCatalogAnswer>[] = [];
  const next = <T>(queue: T[], label: string): T => {
    const answer = queue.shift();
    if (answer === undefined) throw new Error(`no scripted ${label} answer`);
    return answer;
  };
  const client: FreeCoachCreditsClient = {
    readCatalog: async () => {
      calls.push({ route: "catalog" });
      return next(catalogs, "catalog");
    },
    grant: async (body) => {
      calls.push({ route: "grant", body });
      return next(grants, "grant");
    },
    erase: async (body) => {
      calls.push({ route: "erase", body });
      return next(erases, "erase");
    },
  };
  return { client, calls, grants, erases, catalogs };
}

export function fakeGoogle(result: "code" | "canceled" | "not-finished" = "code") {
  const opened: string[] = [];
  let browser: Promise<void> = Promise.resolve();
  const google: GoogleSignIn = async (options) => {
    options.onAuthorizeUrl?.("https://accounts.google.com/o/oauth2/v2/auth?state=synthetic");
    options.onPhase?.("waiting-for-browser");
    await browser;
    if (options.signal.aborted) return { kind: "canceled" };
    if (result !== "code") return { kind: result };
    options.onPhase?.("completing-sign-in");
    const value = await options.exchange({
      code: "fixture-code",
      codeVerifier: "v".repeat(43),
      redirectUri: "http://127.0.0.1:43123/free-coach/callback",
    });
    return { kind: "exchanged", value };
  };
  const holdBrowser = (): (() => void) => {
    let release: () => void = () => undefined;
    browser = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      browser = Promise.resolve();
      release();
    };
  };
  return { google, opened, holdBrowser };
}

export async function followGoogleRedirect(authorizeUrl: string): Promise<void> {
  const url = new URL(authorizeUrl);
  const state = url.searchParams.get("state") ?? "";
  const callback = new URL(url.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", `fixture-code-${state.slice(0, 8)}`);
  callback.searchParams.set("state", state);
  await fetch(callback);
}

export interface DaemonState {
  provider: LlmProvider;
  model: string;
  key: string;
  baseUrl: string | null;
}

export interface FakeDaemon {
  readonly state: DaemonState;
  readonly configures: ConfigureRuntimeRpcParams[];
  readonly events: FreeCoachMainEvent[];
  busy: boolean;
  busyAnswers: number;
  refuseWith: ConfigureRuntimeRpcRefusalReason | null;
  readonly holds: Map<number, Promise<void>>;
  observe: (request: ConfigureRuntimeRpcParams) => Promise<void> | void;
  snapshotFails: boolean;
  readonly connect: (options: unknown) => Promise<{
    handshake: never;
    call: (method: string, params: unknown) => Promise<unknown>;
    close: () => Promise<void>;
  }>;
  snapshot(): RuntimeConfigSnapshot;
}

export function fakeDaemon(initial: Partial<DaemonState> = {}): FakeDaemon {
  const daemon: FakeDaemon = {
    state: {
      provider: initial.provider ?? "anthropic",
      model: initial.model ?? "synthetic/anthropic-model",
      key: initial.key ?? "",
      baseUrl: initial.baseUrl ?? null,
    },
    configures: [],
    events: [],
    busy: false,
    busyAnswers: 0,
    refuseWith: null,
    holds: new Map(),
    observe: () => undefined,
    snapshotFails: false,
    snapshot: () => ({
      schemaVersion: 3,
      llm: {
        provider: daemon.state.provider,
        model: daemon.state.model,
        credential_configured: daemon.state.key !== "",
      },
      intervals: {
        athlete_id: "synthetic-athlete",
        credential_configured: false,
        managedByEnvironment: { athleteId: false },
      },
      session: {
        historyTokenBudgetRatio: 0.3,
        idleMinutes: 0,
        dailyResetHour: 4,
        resetArchiveRetentionDays: 0,
        timezone: "UTC",
        managedByEnvironment: {
          historyTokenBudgetRatio: false,
          idleMinutes: false,
          dailyResetHour: false,
          resetArchiveRetentionDays: false,
          timezone: false,
        },
      },
    }),
    connect: async () => ({
      handshake: undefined as never,
      close: async () => undefined,
      call: async (method, params) => {
        if (method === "getRuntimeConfig") {
          if (daemon.snapshotFails) throw new Error("runtime unavailable");
          return daemon.snapshot();
        }
        if (method === "chat.act") {
          const action = (params as { action: { kind: string; event: FreeCoachMainEvent } }).action;
          daemon.events.push(action.event);
          return { status: "accepted" };
        }
        if (method !== "configureRuntime") throw new Error(`unexpected ${method}`);
        const request = params as ConfigureRuntimeRpcParams;
        daemon.configures.push(request);
        const hold = daemon.holds.get(daemon.configures.length);
        if (hold !== undefined) await hold;
        await daemon.observe(request);
        if (daemon.busy || daemon.busyAnswers > 0) {
          if (!daemon.busy) daemon.busyAnswers -= 1;
          return { schemaVersion: 3, status: "refused", reason: "busy-replying" };
        }
        if (daemon.refuseWith !== null) {
          return { schemaVersion: 3, status: "refused", reason: daemon.refuseWith };
        }
        const llm = request.llm;
        if (llm?.clear_credential === true) {
          if (llm.provider !== daemon.state.provider) {
            return { schemaVersion: 3, status: "refused", reason: "credential-required" };
          }
          daemon.state.key = "";
        } else if (llm !== undefined) {
          if (llm.provider !== undefined && llm.provider !== daemon.state.provider) {
            daemon.state.provider = llm.provider;
            daemon.state.key = "";
          }
          if (llm.model !== undefined) daemon.state.model = llm.model;
          if (llm.api_key !== undefined) daemon.state.key = llm.api_key;
          if (llm.base_url !== undefined) daemon.state.baseUrl = llm.base_url;
        }
        return {
          schemaVersion: 3,
          status: "applied",
          applied: {
            llm: request.llm !== undefined,
            intervals: request.intervals !== undefined,
            session: request.session !== undefined,
          },
        };
      },
    }),
  };
  return daemon;
}

export function sealedEncryption(fail = false): CredentialEncryptionPort {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => {
      if (fail) throw new Error("synthetic storage failure");
      return Buffer.from(`sealed:${Buffer.from(value).toString("base64")}`);
    },
    decryptString: (value) =>
      Buffer.from(value.toString().slice("sealed:".length), "base64").toString(),
  };
}

const roots: string[] = [];

export async function removeHarnessRoots(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

export async function filesHolding(root: string, secret: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...(await filesHolding(path, secret)));
    else if ((await readFile(path)).includes(secret)) found.push(path);
  }
  return found;
}

export interface HarnessOptions {
  readonly daemon?: Partial<DaemonState>;
  readonly endpoints?: FreeCoachEndpoints;
  readonly google?: "code" | "canceled" | "not-finished" | "loopback";
  readonly failVaultWrite?: boolean;
  readonly chatGptProfilePresent?: boolean;
  readonly clock?: TestClock;
  readonly processVault?: (vault: ReadableCredentialVault) => ReadableCredentialVault;
  readonly answerCoachEvents?: boolean;
  readonly coachAnswer?: FreeCoachLinkResult;
}

export type MainProcessOptions = Pick<
  HarnessOptions,
  "clock" | "processVault" | "answerCoachEvents" | "coachAnswer"
>;

interface SharedState {
  readonly root: string;
  readonly daemon: FakeDaemon;
  readonly credits: ReturnType<typeof fakeCredits>;
  readonly usage: DesktopMainUsageEvent[];
  readonly sent: FreeCoachMainEvent[];
  readonly endpoints: FreeCoachEndpoints;
  readonly google: ReturnType<typeof fakeGoogle>;
  readonly erasePending: FreeCoachErasePending;
  readonly options: HarnessOptions;
  onSend: (event: FreeCoachMainEvent) => void;
  runtimeReady: boolean;
}

function startMainProcess(shared: SharedState, options: MainProcessOptions) {
  const { root, daemon, endpoints } = shared;
  const clock: TestClock = options.clock ?? testClock();
  const unanswered = new Promise<FreeCoachLinkResult>(() => undefined);
  const send = async (event: FreeCoachMainEvent): Promise<FreeCoachLinkResult> => {
    if (options.answerCoachEvents === false) return unanswered;
    shared.sent.push(event);
    shared.onSend(event);
    return options.coachAnswer ?? "accepted";
  };
  let seen: ReadableCredentialVault | undefined;
  const requireVault = (): ReadableCredentialVault => {
    if (seen === undefined) throw new Error("vault not ready");
    return seen;
  };
  const switchCommit = createFreeCoachSwitchCommit({
    vault: { deleteCredential: (slot) => requireVault().deleteCredential(slot) },
    runtime: () => port,
    readStoredSlots: async () => requireVault().credentialStatuses(),
    send,
    clock,
  });
  const authority = freeCoachRuntimeAuthority(
    { url: "ws://127.0.0.1:45900/rpc", token: "x".repeat(43), athleteHome: root },
    daemon.connect as never,
    endpoints,
    (provider) => switchCommit.afterLlmApplied(provider),
  );
  const credentials = createCredentialRuntimeApplication({
    configureRuntime: authority.configureRuntime,
    clearRuntimeCredential: authority.clearCredential,
    selectedLlmProvider: async (storedCredentialSlots) =>
      readSelectedLlmProvider(await authority.getRuntimeConfig(), {
        chatGptProfilePresent: shared.options.chatGptProfilePresent ?? false,
        storedCredentialSlots,
      }),
  });
  const vault = createCredentialVault({
    root: join(root, CREDENTIAL_DIRECTORY_NAME),
    encryption: sealedEncryption(shared.options.failVaultWrite),
    applyCredential: (slot, value, selection, catalogSnapshot) =>
      credentials.applyExplicit(
        runtimeConfigurationForCredential(slot, value, selection, catalogSnapshot),
      ),
    reapplyCredential: credentials.reapplyStoredCredential,
    clearCredential: credentials.clearCredential,
  });
  const port: FreeCoachRuntimePort = {
    applyExplicit: (request) => credentials.applyExplicit(request),
    applyExistingLlmSelection: (provider, request) =>
      credentials.applyExistingLlmSelection(provider, request),
    getRuntimeConfig: () => authority.getRuntimeConfig(),
    chatGptProfilePresent: async () => shared.options.chatGptProfilePresent ?? false,
  };
  const google = shared.google;
  const loopback = shared.options.google === "loopback";
  const browser = loopback ? followGoogleRedirect : async () => undefined;
  seen = options.processVault?.(vault) ?? vault;
  const flowsVault = seen;
  const flows = createFreeCoachFlows({
    endpoints,
    credits: shared.credits.client,
    vault: flowsVault,
    readStoredKey: () => flowsVault.readCredential("enduragent-free"),
    runtime: () => (shared.runtimeReady ? port : undefined),
    switchCommit,
    erasePending: shared.erasePending,
    send,
    usage: { record: (event) => shared.usage.push(event) },
    openBrowser: async (url) => {
      google.opened.push(url);
      await browser(url);
    },
    clock,
    ...(loopback ? {} : { google: google.google }),
    signInTimeoutMs: 5_000,
  });
  return { clock, vault, credentials, authority, switchCommit, flows, port };
}

export async function freeCoachHarness(options: HarnessOptions = {}) {
  const root = await mkdtemp(join(tmpdir(), "enduragent-free-coach-main-"));
  roots.push(root);
  const shared: SharedState = {
    root,
    daemon: fakeDaemon(options.daemon),
    credits: fakeCredits(),
    usage: [],
    sent: [],
    endpoints: options.endpoints ?? PRODUCTION_ENDPOINTS,
    google: fakeGoogle(options.google === "loopback" ? "code" : options.google),
    erasePending: createFreeCoachErasePending(root),
    options,
    onSend: () => undefined,
    runtimeReady: true,
  };
  const main = startMainProcess(shared, options);
  const { daemon, credits, usage, sent, google, erasePending } = shared;
  const { vault } = main;
  return {
    root,
    daemon,
    credits,
    usage,
    sent,
    google,
    erasePending,
    ...main,
    setRuntimeReady(ready: boolean) {
      shared.runtimeReady = ready;
    },
    onSend(listener: (event: FreeCoachMainEvent) => void) {
      shared.onSend = listener;
    },
    async relaunch(next: MainProcessOptions = {}) {
      daemon.state.key = "";
      daemon.busy = false;
      daemon.busyAnswers = 0;
      const relaunched = startMainProcess(shared, next);
      await prepareFreeCoachStartup(erasePending, relaunched.vault);
      await relaunched.flows.launch();
      await relaunched.switchCommit.settled();
      return relaunched;
    },
    async storeKey(slot: "enduragent-free" | "openrouter", key: string) {
      const stored = await vault.writeCredential({ slot, value: key });
      await Promise.resolve();
      daemon.configures.length = 0;
      sent.length = 0;
      return stored;
    },
    async slotState(current: Pick<ReadableCredentialVault, "credentialStatuses"> = vault) {
      return (await current.credentialStatuses()).find(
        (status) => status.slot === "enduragent-free",
      );
    },
  };
}

export type FreeCoachHarness = Awaited<ReturnType<typeof freeCoachHarness>>;
