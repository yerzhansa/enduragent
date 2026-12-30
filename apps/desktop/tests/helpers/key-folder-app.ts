import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { RuntimeConfigSnapshot } from "@enduragent/coach-contract";
import { acceptModelCatalogSnapshot } from "@enduragent/core";
import { vi } from "vitest";
import { BUNDLED_MODEL_CATALOG } from "../../../../packages/core/src/model-catalog-seed.js";
import { createAcceptanceKeychainTransport } from "../../src/main/acceptance-credential-backend.js";
import {
  DESKTOP_INTERVALS_SIGN_IN_CHANNEL,
  DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
} from "../../src/main/constants.js";
import {
  createCredentialEnvelopeMutationLock,
  createCredentialMutationLock,
} from "../../src/main/credential-envelope-lock.js";
import { readCredentialRecoveryStatus } from "../../src/main/credential-recovery-status.js";
import { createDesktopCredentialReset } from "../../src/main/credential-reset-orchestration.js";
import { createCredentialVault } from "../../src/main/credential-vault.js";
import { prepareDesktopCredentialEncryption } from "../../src/main/desktop-credential-encryption.js";
import { installDesktopIntervalsIpc } from "../../src/main/intervals-ipc.js";
import { KEYCHAIN_KEY_BYTES } from "../../src/main/keychain-binding.js";
import {
  DESKTOP_CREDENTIAL_DELETE_CHANNEL,
  DESKTOP_CREDENTIAL_RECOVERY_STATUS_CHANNEL,
  DESKTOP_CREDENTIAL_RESET_CHANNEL,
  DESKTOP_CREDENTIAL_WRITE_CHANNEL,
  DESKTOP_LLM_CONFIGURATION_CHANNEL,
  registerOnboardingIpc,
} from "../../src/main/onboarding-ipc.js";
import { createDesktopRendererUrl } from "../../src/main/renderer-navigation.js";
import { unusableKeyFolderFinder, withNamedKeyFolder } from "../../src/main/unusable-key-folder.js";

const accepted = acceptModelCatalogSnapshot(BUNDLED_MODEL_CATALOG);
if (accepted === undefined) throw new TypeError("bundled catalog is invalid");
const CATALOG = {
  ...accepted,
  origin: "bundled",
  revision: BUNDLED_MODEL_CATALOG.revision,
} as const;

const NO_CREDENTIALS: RuntimeConfigSnapshot = {
  schemaVersion: 3,
  llm: { provider: "anthropic", model: "synthetic-model", credential_configured: false },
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

export type BadFolder =
  | "a link"
  | "a file"
  | "a folder of another user"
  | "a folder of another user that cannot be read"
  | "a folder that cannot be read"
  | "a folder with too many files";

export const BAD_FOLDERS: readonly BadFolder[] = [
  "a link",
  "a file",
  "a folder of another user",
  "a folder of another user that cannot be read",
  "a folder that cannot be read",
  "a folder with too many files",
];

export function ownFoldersAsAnotherUser(): void {
  const uid = process.getuid?.() ?? 0;
  vi.spyOn(process as { getuid: () => number }, "getuid").mockReturnValue(uid + 1);
}

export async function putBadFolder(kind: BadFolder, folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true });
  if (kind === "a file") return writeFile(folder, "not a folder", { mode: 0o600 });
  if (kind === "a link") {
    await mkdir(`${folder}-elsewhere`, { mode: 0o700 });
    return symlink(`${folder}-elsewhere`, folder);
  }
  await mkdir(folder, { mode: 0o700 });
  if (kind === "a folder with too many files") {
    for (let file = 0; file < 257; file += 1) await writeFile(join(folder, `${file}.txt`), "");
  }
  if (kind.startsWith("a folder of another user")) ownFoldersAsAnotherUser();
  if (kind.endsWith("cannot be read")) await chmod(folder, 0o000);
}

export async function renameAway(folder: string): Promise<void> {
  if ((await lstat(folder)).isDirectory()) await chmod(folder, 0o700);
  await rename(folder, `${folder} old`);
}

const bases: string[] = [];

export async function removeKeyFolderComputers(): Promise<void> {
  for (const base of bases.splice(0)) {
    await promisify(execFile)("/bin/chmod", ["-R", "u+rwX", base]);
    await rm(base, { recursive: true, force: true });
  }
}

const WINDOWS_STORAGE = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value).reverse(),
  decryptString: (value: Buffer) => Buffer.from(value).reverse().toString(),
};

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

export async function keyFolderComputer(platform: "darwin" | "win32" = "darwin") {
  const base = await mkdtemp(join(await realpath(tmpdir()), "unusable-key-folder-"));
  bases.push(base);
  const credentialRoot = join(base, "credentials-v1");
  const telegramRoot = join(base, "telegram-channel-v1");
  const lockMarkerPath = join(base, "keychain-locked");
  const transport = createAcceptanceKeychainTransport({
    key: randomBytes(KEYCHAIN_KEY_BYTES),
    lockMarkerPath,
  });
  const startApp = async () => {
    const serializeEnvelopeMutation = createCredentialEnvelopeMutationLock();
    const serializeCredentialMutation = createCredentialMutationLock();
    const refuse = (): never => {
      throw new TypeError();
    };
    const encryption = await prepareDesktopCredentialEncryption({
      credentialRoot,
      telegramRoot,
      location: {
        platform,
        packaged: true,
        resourcesPath: "/Applications/Enduragent.app/Contents/Resources",
        applicationPath: "/Applications/Enduragent.app/Contents/Resources/app.asar",
      },
      safeStorage:
        platform === "win32"
          ? WINDOWS_STORAGE
          : {
              isEncryptionAvailable: () => false,
              encryptString: refuse,
              decryptString: refuse,
            },
      createTransport: () => transport,
      serializeEnvelopeMutation,
    });
    const findUnusableKeyFolder = unusableKeyFolderFinder(
      { credentialRoot, telegramRoot },
      platform,
    );
    const vault = withNamedKeyFolder(
      createCredentialVault({
        root: credentialRoot,
        encryption: encryption.encryption,
        platform,
        serializeCredentialMutation,
        serializeEnvelopeMutation,
        prepareEnvelopeWrite: (proof) => encryption.prepareEnvelopeWrite(proof),
        revalidateEnvelopeRemoval: (proof) => encryption.revalidateEnvelopeRemoval(proof),
        applyCredential: async () => undefined,
        clearCredential: async () => "cleared",
      }),
      findUnusableKeyFolder,
    );
    const handlers = new Map<string, Handler>();
    const ipcMain = {
      handle: (channel: string, handler: Handler) => void handlers.set(channel, handler),
      removeHandler: (channel: string) => void handlers.delete(channel),
    } as unknown as IpcMain;
    const recovery = () => readCredentialRecoveryStatus(encryption, findUnusableKeyFolder);
    const runtime = {
      authority: { getRuntimeConfig: async () => NO_CREDENTIALS },
      credentials: { clearCredential: async () => "cleared" as const },
    };
    const never = vi.fn();
    registerOnboardingIpc({
      ipcMain,
      dialog: { showOpenDialog: never },
      window: {} as never,
      vault,
      chatGptAuth: {} as never,
      claudeCli: {} as never,
      getRuntimeConfig: async () => NO_CREDENTIALS,
      modelCatalog: { current: () => CATALOG },
      applyExistingLlmSelection: async () => false,
      isTrusted: () => true,
      signInWaitsForReply: () => false,
      checkIntervalsCredentialOwner: async () => "unowned",
      credentialRecoveryStatus: recovery,
      retryCredentialRecovery: () => encryption.retryKeychain().then(recovery),
      resetAllCredentials: createDesktopCredentialReset({
        serializeCredentialMutation,
        currentRuntimeBinding: () => runtime,
        lifecycleSnapshot: () => ({ status: "ready", generation: 1 }),
        managedModelCredentials: new Set(),
        configDir: base,
        deleteChatGptProfile: () => undefined,
        credentialRoot,
        telegramRoot,
        platform,
        serializeEnvelopeMutation,
        deleteKeyForCredentialReset: encryption.deleteKeyForCredentialReset,
        credentialRuntimeState: new Map(),
        onRuntimeStateChange: () => undefined,
        vault,
      }),
      revokeIntervalsAccess: async () => "revoked",
      findUnusableKeyFolder,
      openRouter: {
        ports: {
          openExternal: async () => undefined,
          signIn: async () => `sk-or-v1-${"5".repeat(64)}`,
          startCodeSignIn: never,
          readCreditStatus: async () => "never-paid",
        },
        clipboard: { readText: async () => "", clear: () => undefined },
        readStoredKey: async () => undefined,
      },
      openRouterFreeRoute: {
        store: { load: async () => null, save: async () => true, forget: async () => true },
        applyRoute: async () => true,
      },
    });
    installDesktopIntervalsIpc({
      ipcMain,
      openExternal: async () => undefined,
      signIn: async () => ({
        credential: "intervals-oauth:synthetic-token",
        scope: "ACTIVITY:READ,WELLNESS:READ,CALENDAR:WRITE,SETTINGS:WRITE",
        athleteId: "101",
        athleteName: "Test Athlete",
      }),
      isTrusted: () => true,
      signal: new AbortController().signal,
      vault,
      signInWaitsForReply: () => false,
      verifyCredential: async () => ({ status: "verified" }),
    });
    const sender = {
      isDestroyed: () => false,
      mainFrame: { url: createDesktopRendererUrl("A".repeat(43)) },
      send: () => undefined,
      once: () => undefined,
      removeListener: () => undefined,
    };
    const invoke = async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const handler = handlers.get(channel);
      if (handler === undefined) throw new Error(`no handler for ${channel}`);
      return handler({ sender } as unknown as IpcMainInvokeEvent, ...args);
    };
    return {
      vault,
      findUnusableKeyFolder,
      recovery: () => invoke(DESKTOP_CREDENTIAL_RECOVERY_STATUS_CHANNEL),
      saveKey: () =>
        invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, { slot: "anthropic", value: "synthetic-key" }),
      deleteKey: () => invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, { credential: "anthropic" }),
      removeAll: () => invoke(DESKTOP_CREDENTIAL_RESET_CHANNEL),
      signInIntervals: () => invoke(DESKTOP_INTERVALS_SIGN_IN_CHANNEL),
      signInOpenRouter: async () => {
        await invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL);
        return invoke(DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, {
          operationId: "synthetic-operation",
          selection: {
            catalogRevision: CATALOG.revision,
            provider: "openrouter",
            model: "synthetic-model",
            endpoint: { mode: "default" },
          },
        });
      },
    };
  };
  return { base, credentialRoot, telegramRoot, lockMarkerPath, startApp };
}
