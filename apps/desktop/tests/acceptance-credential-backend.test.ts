import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptanceCredentialBackendForApp,
  createAcceptanceKeychainTransport,
  createAcceptanceSafeStorage,
  resolveAcceptanceCredentialBackend,
  seedAcceptanceCredentials,
} from "../src/main/acceptance-credential-backend.js";

const temporaryRoots: string[] = [];

function eligibility(
  overrides: Partial<Parameters<typeof resolveAcceptanceCredentialBackend>[0]> = {},
) {
  return resolveAcceptanceCredentialBackend({
    isPackaged: false,
    backend: "memory",
    disposableContext: true,
    ...overrides,
  });
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe("acceptance credential backend eligibility", () => {
  it("allows an explicitly requested development memory backend", () => {
    expect(eligibility()?.key).toHaveLength(32);
  });

  it.each([
    ["a persistent development app", { disposableContext: false }],
    ["a packaged app", { isPackaged: true }],
    ["a file backend", { backend: "file" }],
    ["no requested backend", { backend: undefined }],
  ])("rejects %s", (_case, overrides) => {
    expect(eligibility(overrides)).toBeUndefined();
  });
});

describe("acceptance legacy Intervals key seed", () => {
  const LEGACY = "k".repeat(32);
  const app = { isPackaged: false };

  function backendFor(input: {
    readonly hidden?: boolean;
    readonly backend?: string;
    readonly legacyKey?: string;
  }) {
    return acceptanceCredentialBackendForApp({
      app,
      hidden: input.hidden ?? true,
      environment: {
        ENDURAGENT_ACCEPTANCE_CREDENTIAL_BACKEND: input.backend ?? "memory",
        ENDURAGENT_DISPOSABLE_SAFE_STORAGE_CONTEXT: "1",
        ENDURAGENT_ACCEPTANCE_LEGACY_INTERVALS_KEY: input.legacyKey,
      },
    });
  }

  it("carries a pasted-key shaped value on a hidden memory backend", () => {
    expect(backendFor({ legacyKey: LEGACY })?.legacyIntervalsKey).toBe(LEGACY);
  });

  it.each([
    ["a visible window", { hidden: false, legacyKey: LEGACY }],
    ["no acceptance backend", { backend: "none", legacyKey: LEGACY }],
    ["no value", {}],
    ["an empty value", { legacyKey: " " }],
    ["a browser sign-in value", { legacyKey: "intervals-oauth:fixture-token" }],
  ] as const)("carries nothing with %s", (_case, input) => {
    expect(backendFor(input)?.legacyIntervalsKey).toBeUndefined();
  });

  it("stores the pasted key without applying it, and nothing without one", async () => {
    const writeCredential = vi.fn(async () => ({
      slot: "intervals-icu" as const,
      status: "configured" as const,
      runtimeReady: false,
    }));

    await seedAcceptanceCredentials(backendFor({}), { writeCredential });
    await seedAcceptanceCredentials(undefined, { writeCredential });
    expect(writeCredential).not.toHaveBeenCalled();

    await seedAcceptanceCredentials(backendFor({ legacyKey: LEGACY }), { writeCredential });
    expect(writeCredential).toHaveBeenCalledExactlyOnceWith(
      { slot: "intervals-icu", value: LEGACY },
      { activate: false },
    );
  });
});

describe("acceptance Keychain lock marker", () => {
  const lockMarkerPath = "/tmp/acceptance-keychain-locked";

  it("is carried only by a backend the acceptance gates allow", () => {
    expect(eligibility({ lockMarkerPath })).toMatchObject({ lockMarkerPath });
    expect(eligibility({ isPackaged: true, lockMarkerPath })).toBeUndefined();
    expect(eligibility({ disposableContext: false, lockMarkerPath })).toBeUndefined();
    expect(eligibility({ lockMarkerPath: "relative/locked" })).not.toHaveProperty("lockMarkerPath");
  });

  it("answers like a locked Keychain while the marker exists, and normally once it is gone", async () => {
    const root = await mkdtemp(join(tmpdir(), "acceptance-lock-"));
    temporaryRoots.push(root);
    const marker = join(root, "locked");
    await writeFile(marker, "");
    const selected = eligibility({ lockMarkerPath: marker });
    if (selected === undefined) throw new Error("memory backend was not selected");
    const transport = createAcceptanceKeychainTransport(selected);
    const service = "acceptance";

    await expect(transport.send({ op: "probe", service })).resolves.toMatchObject({ ok: true });
    await expect(transport.send({ op: "retry-created-key-rollback", service })).resolves.toEqual({
      ok: true,
      op: "retry-created-key-rollback",
    });
    await expect(transport.send({ op: "read-key", service })).resolves.toEqual({
      ok: false,
      code: "keychain-locked",
    });
    await expect(transport.send({ op: "create-key", service })).resolves.toEqual({
      ok: false,
      code: "keychain-locked",
      creationRollbackPending: false,
    });
    await expect(transport.send({ op: "delete-key", service })).resolves.toEqual({
      ok: false,
      code: "keychain-locked",
    });

    await rm(marker);
    await expect(transport.send({ op: "read-key", service })).resolves.toEqual({
      ok: true,
      op: "read-key",
      key: selected.key,
    });
  });
});

describe("in-memory acceptance safeStorage", () => {
  it("encrypts and decrypts with the in-memory key and refuses mismatched keys", () => {
    const first = eligibility();
    const second = eligibility();
    if (first === undefined || second === undefined) throw new Error("expected memory backends");
    const storageA = createAcceptanceSafeStorage(first);
    const storageB = createAcceptanceSafeStorage(second);
    expect(storageA.isEncryptionAvailable()).toBe(true);
    expect(storageA.getSelectedStorageBackend?.()).toBe("acceptance_memory");
    const sealed = storageA.encryptString("sk-test-secret");
    expect(sealed.includes(Buffer.from("sk-test-secret"))).toBe(false);
    expect(storageA.decryptString(sealed)).toBe("sk-test-secret");
    expect(() => storageB.decryptString(sealed)).toThrow();
  });
});
