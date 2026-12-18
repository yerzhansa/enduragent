import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { connectCoachClient } from "@enduragent/coach-client";
import { FREE_COACH_PROVIDER, type LlmProvider } from "@enduragent/coach-contract";
import { createFreeCoachCreditsClient } from "@enduragent/core";
import { shell, type BrowserWindow, type IpcMain, type IpcMainInvokeEvent } from "electron";
import { hasChatGptProfile } from "../chatgpt-auth.js";
import {
  createConnectionRuntimeAuthority,
  type CredentialRuntimeApplication,
  type RuntimeConfigurationAuthority,
} from "../credential-runtime.js";
import type { CredentialVault, ReadableCredentialVault } from "../credential-vault.js";
import type { DesktopMainUsageEvent } from "../desktop-usage.js";
import { isTrustedConnectionRequest } from "../security.js";
import { createFreeCoachCoachLink } from "./coach-link.js";
import {
  resolveFreeCoachEndpoints,
  type FreeCoachEndpointInput,
  type FreeCoachEndpoints,
} from "./endpoints.js";
import { createFreeCoachErasePending, prepareFreeCoachStartup } from "./erase-pending.js";
import { createFreeCoachFlows } from "./flows.js";
import { installFreeCoachIpc } from "./ipc.js";
import type { FreeCoachRuntimePort } from "./runtime-port.js";
import { routeFreeCoachEndpoint } from "./runtime-request.js";
import { createFreeCoachSwitchCommit, type FreeCoachSwitchCommit } from "./switch-commit.js";
import { REAL_RUNTIME_RETRY_CLOCK } from "./runtime-retry.js";

type RuntimeConnection = Parameters<typeof createConnectionRuntimeAuthority>[0];

export interface FreeCoachBinding {
  readonly authority: RuntimeConfigurationAuthority;
  readonly credentials: Pick<
    CredentialRuntimeApplication,
    "applyExplicit" | "applyExistingLlmSelection"
  >;
}

export interface FreeCoachInstallInput {
  readonly ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  readonly vault: ReadableCredentialVault;
  readonly desktopUsage: { record(event: DesktopMainUsageEvent): void };
  readonly currentWindow: () => BrowserWindow | null;
  readonly lifecycle: { snapshot(): { readonly status: string } };
  readonly isTrusted?: typeof isTrustedConnectionRequest;
}

export interface FreeCoachWiring {
  runtimeAuthority(connection: RuntimeConnection): RuntimeConfigurationAuthority;
  keyLost(): void;
  prepareStartup(
    vault: Pick<CredentialVault, "deleteCredential" | "reapplyConfigured">,
  ): Promise<void>;
  install(input: FreeCoachInstallInput): void;
}

export function freeCoachRuntimeAuthority(
  connection: RuntimeConnection,
  connect: typeof connectCoachClient,
  endpoints: Pick<FreeCoachEndpoints, "openRouterBaseUrl">,
  afterLlmApplied: (provider: LlmProvider) => void,
): RuntimeConfigurationAuthority {
  const authority = createConnectionRuntimeAuthority(connection, connect, { afterLlmApplied });
  const route = routeFreeCoachEndpoint(endpoints);
  return {
    ...authority,
    configureRuntime: (request, signal) => authority.configureRuntime(route(request), signal),
  };
}

function browserOpener(endpoints: FreeCoachEndpoints): (url: string) => Promise<void> {
  const log = endpoints.authorizeLog;
  if (log === null) return (url) => shell.openExternal(url);
  return (url) => appendFile(log, `${url}\n`, { mode: 0o600 });
}

export function freeCoachWiring(
  gate: FreeCoachEndpointInput,
  currentBinding: () => FreeCoachBinding | undefined,
  stateRoot: string,
  connect: typeof connectCoachClient = connectCoachClient,
): FreeCoachWiring {
  const endpoints = resolveFreeCoachEndpoints(gate);
  const erasePending = createFreeCoachErasePending(stateRoot);
  const connections = new WeakMap<RuntimeConfigurationAuthority, RuntimeConnection>();
  let lifecycle: FreeCoachInstallInput["lifecycle"] | undefined;
  let switchCommit: FreeCoachSwitchCommit | undefined;

  const ready = (): { binding: FreeCoachBinding; connection: RuntimeConnection } | undefined => {
    const binding = currentBinding();
    if (binding === undefined || lifecycle?.snapshot().status !== "ready") return undefined;
    const connection = connections.get(binding.authority);
    return connection === undefined ? undefined : { binding, connection };
  };
  const link = createFreeCoachCoachLink({ connection: () => ready()?.connection, connect });
  const runtime = (): FreeCoachRuntimePort | undefined => {
    const current = ready();
    if (current === undefined) return undefined;
    const { binding, connection } = current;
    return {
      applyExplicit: (request) => binding.credentials.applyExplicit(request),
      applyExistingLlmSelection: (provider, request) =>
        binding.credentials.applyExistingLlmSelection(provider, request),
      getRuntimeConfig: () => binding.authority.getRuntimeConfig(),
      chatGptProfilePresent: () => hasChatGptProfile(join(connection.athleteHome, "config")),
    };
  };

  return {
    runtimeAuthority(connection) {
      const authority = freeCoachRuntimeAuthority(connection, connect, endpoints, (provider) =>
        switchCommit?.afterLlmApplied(provider),
      );
      connections.set(authority, connection);
      return authority;
    },
    keyLost() {
      if (lifecycle !== undefined) void link.send({ kind: "key-lost" });
    },
    prepareStartup: (vault) => prepareFreeCoachStartup(erasePending, vault),
    install(input) {
      lifecycle = input.lifecycle;
      const { vault } = input;
      const commit = createFreeCoachSwitchCommit({
        vault,
        runtime,
        readStoredSlots: () => vault.credentialStatuses(),
        send: (event) => link.send(event),
        clock: REAL_RUNTIME_RETRY_CLOCK,
      });
      switchCommit = commit;
      const flows = createFreeCoachFlows({
        endpoints,
        credits: createFreeCoachCreditsClient({ origin: endpoints.creditsOrigin }),
        vault,
        readStoredKey: () => vault.readCredential(FREE_COACH_PROVIDER),
        runtime,
        switchCommit: commit,
        erasePending,
        send: (event) => link.send(event),
        usage: input.desktopUsage,
        openBrowser: browserOpener(endpoints),
      });
      const isTrusted = input.isTrusted ?? isTrustedConnectionRequest;
      installFreeCoachIpc({
        ipcMain: input.ipcMain,
        isTrusted: (event: IpcMainInvokeEvent) =>
          isTrusted(event, input.currentWindow() ?? undefined),
        flows,
      });
      void flows.launch();
    },
  };
}
