import { randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { intervalsCredentialKind } from "@enduragent/core";
import type { CredentialEncryptionPort, CredentialVault } from "./credential-vault.js";
import {
  openCredentialEnvelope,
  sealCredentialEnvelope,
} from "./keychain-credential-encryption.js";
import {
  KEYCHAIN_KEY_BYTES,
  KEYCHAIN_TEAM_IDENTIFIER,
  type KeychainBindingTransport,
} from "./keychain-binding.js";

export type AcceptanceCredentialBackend = Readonly<{
  key: Buffer;
  lockMarkerPath?: string;
  legacyIntervalsKey?: string;
}>;

interface AcceptanceCredentialBackendInput {
  readonly isPackaged: boolean;
  readonly backend: string | undefined;
  readonly disposableContext: boolean;
  readonly lockMarkerPath?: string | undefined;
}

export function resolveAcceptanceCredentialBackend(
  input: AcceptanceCredentialBackendInput,
): AcceptanceCredentialBackend | undefined {
  const backend = eligibleBackend(input);
  const marker = input.lockMarkerPath;
  return backend === undefined || marker === undefined || !isAbsolute(marker)
    ? backend
    : { ...backend, lockMarkerPath: marker };
}

export function acceptanceCredentialBackendForApp(input: {
  readonly app: Readonly<{ isPackaged: boolean }>;
  readonly hidden: boolean;
  readonly environment: Readonly<Record<string, string | undefined>>;
}): AcceptanceCredentialBackend | undefined {
  const { app, environment } = input;
  const backend = resolveAcceptanceCredentialBackend({
    isPackaged: app.isPackaged,
    backend: environment.ENDURAGENT_ACCEPTANCE_CREDENTIAL_BACKEND,
    disposableContext:
      environment.CI === "true" || environment.ENDURAGENT_DISPOSABLE_SAFE_STORAGE_CONTEXT === "1",
    lockMarkerPath: environment.ENDURAGENT_ACCEPTANCE_KEYCHAIN_LOCK_FILE,
  });
  const legacyIntervalsKey = environment.ENDURAGENT_ACCEPTANCE_LEGACY_INTERVALS_KEY?.trim() ?? "";
  return backend !== undefined &&
    input.hidden &&
    legacyIntervalsKey.length > 0 &&
    intervalsCredentialKind(legacyIntervalsKey) === "api-key"
    ? { ...backend, legacyIntervalsKey }
    : backend;
}

export async function seedAcceptanceCredentials(
  backend: AcceptanceCredentialBackend | undefined,
  vault: Pick<CredentialVault, "writeCredential">,
): Promise<void> {
  const value = backend?.legacyIntervalsKey;
  if (value === undefined) return;
  await vault.writeCredential({ slot: "intervals-icu", value }, { activate: false });
}

function eligibleBackend(
  input: AcceptanceCredentialBackendInput,
): AcceptanceCredentialBackend | undefined {
  return !input.isPackaged && input.backend === "memory" && input.disposableContext
    ? { key: randomBytes(KEYCHAIN_KEY_BYTES) }
    : undefined;
}

function memoryTransport(initialKey: Buffer): KeychainBindingTransport {
  let key: Buffer | undefined = Buffer.from(initialKey);
  return {
    async send(request) {
      if (request.op === "probe") {
        return { ok: true, op: "probe", teamIdentifier: KEYCHAIN_TEAM_IDENTIFIER };
      }
      if (request.op === "read-key") {
        return key === undefined
          ? { ok: false, code: "item-not-found" }
          : { ok: true, op: "read-key", key: Buffer.from(key) };
      }
      if (request.op === "create-key") {
        key ??= randomBytes(KEYCHAIN_KEY_BYTES);
        return { ok: true, op: "create-key", key: Buffer.from(key) };
      }
      if (request.op === "retry-created-key-rollback") {
        return { ok: true, op: "retry-created-key-rollback" };
      }
      const deleted = key !== undefined;
      key?.fill(0);
      key = undefined;
      return { ok: true, op: "delete-key", deleted };
    },
  };
}

function lockedWhileMarkerExists(
  transport: KeychainBindingTransport,
  markerPath: string,
): KeychainBindingTransport {
  return {
    async send(request) {
      if (request.op === "probe" || request.op === "retry-created-key-rollback") {
        return await transport.send(request);
      }
      const locked = await access(markerPath).then(
        () => true,
        () => false,
      );
      if (!locked) return await transport.send(request);
      return request.op === "create-key"
        ? { ok: false, code: "keychain-locked", creationRollbackPending: false }
        : { ok: false, code: "keychain-locked" };
    },
  };
}

export function createAcceptanceKeychainTransport(
  backend: AcceptanceCredentialBackend,
): KeychainBindingTransport {
  const transport = memoryTransport(backend.key);
  return backend.lockMarkerPath === undefined
    ? transport
    : lockedWhileMarkerExists(transport, backend.lockMarkerPath);
}

export function createAcceptanceSafeStorage(
  backend: AcceptanceCredentialBackend,
): CredentialEncryptionPort {
  const key = Buffer.from(backend.key);
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => sealCredentialEnvelope(key, value),
    decryptString: (buffer) => openCredentialEnvelope(key, buffer),
    getSelectedStorageBackend: () => "acceptance_memory",
  };
}

export function acceptanceCredentialEncryptionPorts(
  backend: AcceptanceCredentialBackend | undefined,
  platform: NodeJS.Platform,
  fallbackSafeStorage: CredentialEncryptionPort,
): {
  readonly safeStorage: CredentialEncryptionPort;
  readonly createTransport?: () => KeychainBindingTransport;
} {
  if (backend === undefined) return { safeStorage: fallbackSafeStorage };
  return {
    safeStorage: platform === "linux" ? createAcceptanceSafeStorage(backend) : fallbackSafeStorage,
    createTransport: () => createAcceptanceKeychainTransport(backend),
  };
}
