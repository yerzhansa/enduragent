import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeConfigSnapshot } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesktopCredentialReset } from "../src/main/credential-reset-orchestration.js";
import { DESKTOP_CREDENTIAL_SLOTS as SLOT_MODULE_SLOTS } from "../src/main/credential-slots.js";
import {
  CREDENTIAL_DIRECTORY_NAME,
  DESKTOP_CREDENTIAL_SLOTS,
  createCredentialVault,
  type CredentialEncryptionPort,
  type CredentialRuntimeState,
  type DesktopCredentialSlot,
} from "../src/main/credential-vault.js";

const FREE_COACH_KEY = `sk-or-v1-${"0".repeat(64)}`;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function dataRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "enduragent-free-coach-slot-"));
  roots.push(root);
  return root;
}

function encryption(): CredentialEncryptionPort {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`sealed:${Buffer.from(value).toString("base64")}`),
    decryptString: (value) =>
      Buffer.from(value.toString().slice("sealed:".length), "base64").toString(),
  };
}

async function filesUnder(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else found.push(path);
  }
  return found;
}

function freeCoachRuntime(): RuntimeConfigSnapshot {
  return {
    schemaVersion: 3,
    llm: {
      provider: "enduragent-free",
      model: "synthetic/free-model",
      credential_configured: true,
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
  };
}

describe("the Free Coach key slot", () => {
  it("is one of the credential slots, kept in its own module", () => {
    expect(DESKTOP_CREDENTIAL_SLOTS).toBe(SLOT_MODULE_SLOTS);
    expect(DESKTOP_CREDENTIAL_SLOTS).toContain("enduragent-free");
  });

  it("stores the key encrypted and nowhere else in the data folder", async () => {
    const root = await dataRoot();
    const applyCredential = vi.fn(async () => undefined);
    const vault = createCredentialVault({
      root: join(root, CREDENTIAL_DIRECTORY_NAME),
      encryption: encryption(),
      applyCredential,
    });

    await expect(
      vault.writeCredential({ slot: "enduragent-free", value: FREE_COACH_KEY }),
    ).resolves.toEqual({ slot: "enduragent-free", status: "configured", runtimeReady: true });

    const files = await filesUnder(root);
    expect(files.map((file) => file.slice(root.length))).toEqual([
      `/${CREDENTIAL_DIRECTORY_NAME}/enduragent-free.bin`,
    ]);
    for (const file of files) {
      expect((await readFile(file)).includes(FREE_COACH_KEY)).toBe(false);
    }
    await expect(stat(join(root, "auth-profiles.json"))).rejects.toThrow();
    await expect(vault.credentialStatuses()).resolves.toContainEqual({
      slot: "enduragent-free",
      state: "configured",
      runtimeState: "active",
    });
  });

  it("is cleared by a credential store reset, which then reports the key as lost", async () => {
    const events: string[] = [];
    const credentialRuntimeState = new Map<DesktopCredentialSlot, CredentialRuntimeState>([
      ["enduragent-free", "active"],
    ]);
    const binding = {
      authority: { getRuntimeConfig: async () => freeCoachRuntime() },
      credentials: {
        clearCredential: async (credential: string) => {
          events.push(`clear:${credential}`);
          return "cleared" as const;
        },
      },
    };
    const reset = createDesktopCredentialReset({
      serializeCredentialMutation: (operation) => operation(),
      currentRuntimeBinding: () => binding,
      lifecycleSnapshot: () => ({ status: "ready", generation: 1 }),
      managedModelCredentials: new Set(["anthropic", "openrouter", "enduragent-free"]),
      resetTelegramRuntime: async () => true,
      configDir: "/synthetic/config",
      deleteChatGptProfile: () => undefined,
      credentialRoot: "/synthetic/credentials",
      telegramRoot: "/synthetic/telegram",
      serializeEnvelopeMutation: (operation) => operation({} as never),
      deleteKeyForCredentialReset: async () => ({ status: "deleted" }),
      credentialRuntimeState,
      onRuntimeStateChange: () => undefined,
      vault: {
        forgetStorageStateAfterReset: async () => {
          events.push("forget-storage");
        },
      },
      resetEncryptedCredentialStorage: async () => {
        events.push("storage-reset");
        return { status: "reset", keyCleanupPending: false };
      },
      afterReset: () => events.push("key-lost"),
    });

    await expect(reset()).resolves.toEqual({ status: "reset", keyCleanupPending: false });

    expect(events).toEqual([
      "clear:enduragent-free",
      "storage-reset",
      "forget-storage",
      "key-lost",
    ]);
  });

  it("reports no lost key when the reset is refused", async () => {
    const afterReset = vi.fn();
    const reset = createDesktopCredentialReset({
      serializeCredentialMutation: (operation) => operation(),
      currentRuntimeBinding: () => undefined,
      lifecycleSnapshot: () => ({ status: "ready", generation: 1 }),
      managedModelCredentials: new Set(["enduragent-free"]),
      resetTelegramRuntime: async () => true,
      configDir: "/synthetic/config",
      deleteChatGptProfile: () => undefined,
      credentialRoot: "/synthetic/credentials",
      telegramRoot: "/synthetic/telegram",
      serializeEnvelopeMutation: (operation) => operation({} as never),
      deleteKeyForCredentialReset: async () => ({ status: "deleted" }),
      credentialRuntimeState: new Map(),
      onRuntimeStateChange: () => undefined,
      vault: { forgetStorageStateAfterReset: async () => undefined },
      afterReset,
    });

    await expect(reset()).resolves.toEqual({ status: "refused", reason: "runtime-unavailable" });
    expect(afterReset).not.toHaveBeenCalled();
  });
});
