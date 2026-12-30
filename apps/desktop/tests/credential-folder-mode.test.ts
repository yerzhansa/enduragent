import { randomBytes } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCredentialEnvelopeMutationLock,
  createCredentialMutationLock,
} from "../src/main/credential-envelope-lock.js";
import { resetEncryptedCredentialStorage } from "../src/main/credential-reset.js";
import { createCredentialVault } from "../src/main/credential-vault.js";
import { prepareDesktopCredentialEncryption } from "../src/main/desktop-credential-encryption.js";
import {
  KEYCHAIN_KEY_BYTES,
  KEYCHAIN_TEAM_IDENTIFIER,
  type KeychainBindingTransport,
} from "../src/main/keychain-binding.js";

const swap = vi.hoisted(() => ({ path: "", run: undefined as (() => Promise<void>) | undefined }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const swapAfterwards =
    <Arguments extends readonly [unknown, ...unknown[]], Result>(
      first: (...args: Arguments) => Promise<Result>,
    ) =>
    async (...args: Arguments): Promise<Result> => {
      const result = await first(...args);
      const run = swap.run;
      if (args[0] !== swap.path || run === undefined) return result;
      swap.run = undefined;
      await run();
      return result;
    };
  return {
    ...real,
    open: swapAfterwards(real.open as never),
    lstat: swapAfterwards(real.lstat as never),
  };
});

const posixDescribe = describe.skipIf(process.platform === "win32");
const bases: string[] = [];

afterEach(async () => {
  swap.path = "";
  swap.run = undefined;
  vi.restoreAllMocks();
  for (const base of bases.splice(0)) await rm(base, { recursive: true, force: true });
});

async function modeOf(path: string): Promise<number> {
  return (await lstat(path)).mode & 0o777;
}

function keychain() {
  let key: Buffer | undefined;
  const transport: KeychainBindingTransport = {
    async send(request) {
      switch (request.op) {
        case "probe":
          return { ok: true, op: "probe", teamIdentifier: KEYCHAIN_TEAM_IDENTIFIER };
        case "read-key":
          return key === undefined
            ? { ok: false, code: "item-not-found" }
            : { ok: true, op: "read-key", key: Buffer.from(key) };
        case "create-key":
          key ??= randomBytes(KEYCHAIN_KEY_BYTES);
          return { ok: true, op: "create-key", key: Buffer.from(key) };
        case "retry-created-key-rollback":
          return { ok: true, op: "retry-created-key-rollback" };
        case "delete-key": {
          const deleted = key !== undefined;
          key = undefined;
          return { ok: true, op: "delete-key", deleted };
        }
      }
    },
  };
  return { transport, holdsKey: () => key !== undefined };
}

async function computer() {
  const base = await mkdtemp(join(await realpath(tmpdir()), "credential-folder-mode-"));
  bases.push(base);
  const mac = keychain();
  const credentialRoot = join(base, "credentials-v1");
  const telegramRoot = join(base, "telegram-channel-v1");
  const startApp = async () => {
    const serializeEnvelopeMutation = createCredentialEnvelopeMutationLock();
    const encryption = await prepareDesktopCredentialEncryption({
      credentialRoot,
      telegramRoot,
      location: {
        platform: "darwin",
        packaged: true,
        resourcesPath: "/Applications/Enduragent.app/Contents/Resources",
        applicationPath: "/Applications/Enduragent.app/Contents/Resources/app.asar",
      },
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: () => {
          throw new TypeError();
        },
        decryptString: () => {
          throw new TypeError();
        },
      },
      createTransport: () => mac.transport,
      serializeEnvelopeMutation,
    });
    const vault = createCredentialVault({
      root: credentialRoot,
      encryption: encryption.encryption,
      platform: "darwin",
      serializeCredentialMutation: createCredentialMutationLock(),
      serializeEnvelopeMutation,
      prepareEnvelopeWrite: (proof) => encryption.prepareEnvelopeWrite(proof),
      revalidateEnvelopeRemoval: (proof) => encryption.revalidateEnvelopeRemoval(proof),
      observeEnvelopeRemoved: async (proof) => {
        await encryption.retireKeychainKey(proof);
      },
      applyCredential: async () => undefined,
      clearCredential: async () => "cleared",
    });
    return {
      vault,
      backend: encryption.selection.status,
      save: (slot: "anthropic" | "openai", value: string) =>
        vault.writeCredential({ slot, value }, { activate: false }),
      removeAll: () =>
        resetEncryptedCredentialStorage({
          credentialRoot,
          telegramRoot,
          platform: "darwin",
          serializeEnvelopeMutation,
          deleteKey: encryption.deleteKeyForCredentialReset,
        }),
    };
  };
  return { base, credentialRoot, telegramRoot, startApp, holdsKey: mac.holdsKey };
}

async function computerWithSavedKeys() {
  const mac = await computer();
  const app = await mac.startApp();
  await expect(app.save("anthropic", "first-key")).resolves.toMatchObject({ status: "configured" });
  await expect(app.save("openai", "second-key")).resolves.toMatchObject({ status: "configured" });
  return mac;
}

posixDescribe("a credential folder with the wrong mode", () => {
  it.each([
    ["0755", 0o755],
    ["0777", 0o777],
    ["0750", 0o750],
    ["0500", 0o500],
  ])("gets its mode back at the start and the saved keys open again (%s)", async (_name, mode) => {
    const mac = await computerWithSavedKeys();
    await chmod(mac.credentialRoot, mode);

    const app = await mac.startApp();

    expect(app.backend).toBe("keychain");
    expect(await modeOf(mac.credentialRoot)).toBe(0o700);
    await expect(app.vault.readCredential("anthropic")).resolves.toBe("first-key");
    await expect(app.vault.readCredential("openai")).resolves.toBe("second-key");
    expect(mac.holdsKey()).toBe(true);
  });

  it("lets the athlete save and remove a key without leaving the app", async () => {
    const mac = await computerWithSavedKeys();
    await chmod(mac.credentialRoot, 0o755);
    const app = await mac.startApp();

    await expect(app.save("anthropic", "new-key")).resolves.toMatchObject({ status: "configured" });
    await expect(app.vault.readCredential("anthropic")).resolves.toBe("new-key");
    await expect(app.vault.deleteCredential("openai")).resolves.toMatchObject({
      status: "deleted",
    });
  });

  it("lets Remove all credentials empty the folder", async () => {
    const mac = await computerWithSavedKeys();
    await chmod(mac.credentialRoot, 0o755);
    const app = await mac.startApp();

    await expect(app.removeAll()).resolves.toEqual({ status: "reset", keyCleanupPending: false });
    await expect(app.vault.credentialStatuses()).resolves.toEqual(
      expect.arrayContaining([{ slot: "anthropic", state: "missing", runtimeState: null }]),
    );
  });

  it("leaves a folder of another user as it is", async () => {
    const mac = await computerWithSavedKeys();
    await chmod(mac.credentialRoot, 0o755);
    const uid = process.getuid?.() ?? 0;
    vi.spyOn(process as { getuid: () => number }, "getuid").mockReturnValue(uid + 1);

    const app = await mac.startApp();

    expect(app.backend).toBe("refused");
    expect(await modeOf(mac.credentialRoot)).toBe(0o755);
    await expect(app.save("anthropic", "new-key")).resolves.toMatchObject({ status: "refused" });
  });

  it("leaves a symbolic link and the folder behind it as they are", async () => {
    const mac = await computerWithSavedKeys();
    const elsewhere = join(mac.base, "elsewhere");
    await rename(mac.credentialRoot, elsewhere);
    await chmod(elsewhere, 0o755);
    await symlink(elsewhere, mac.credentialRoot);

    const app = await mac.startApp();

    expect(app.backend).toBe("refused");
    expect((await lstat(mac.credentialRoot)).isSymbolicLink()).toBe(true);
    expect(await modeOf(elsewhere)).toBe(0o755);
    await expect(app.save("anthropic", "new-key")).resolves.toMatchObject({ status: "refused" });
  });

  it("leaves a file in the place of the folder as it is", async () => {
    const mac = await computer();
    await writeFile(mac.credentialRoot, "not a folder", { mode: 0o644 });

    const app = await mac.startApp();

    expect(app.backend).toBe("refused");
    expect(await modeOf(mac.credentialRoot)).toBe(0o644);
    await expect(readFile(mac.credentialRoot, "utf8")).resolves.toBe("not a folder");
  });

  it("never changes a folder that was put in its place after the check", async () => {
    const mac = await computerWithSavedKeys();
    await chmod(mac.credentialRoot, 0o755);
    const elsewhere = join(mac.base, "elsewhere");
    await mkdir(elsewhere, { mode: 0o755 });
    await chmod(elsewhere, 0o755);
    swap.path = mac.credentialRoot;
    swap.run = async () => {
      await rename(mac.credentialRoot, join(mac.base, "moved"));
      await symlink(elsewhere, mac.credentialRoot);
    };

    const app = await mac.startApp();

    expect(swap.run, "the folder was swapped during the start").toBeUndefined();
    expect(await modeOf(elsewhere)).toBe(0o755);
    expect(app.backend).toBe("refused");
  });

  it("leaves the mode of a saved key file as it is", async () => {
    const mac = await computerWithSavedKeys();
    await chmod(join(mac.credentialRoot, "anthropic.bin"), 0o644);
    await chmod(mac.credentialRoot, 0o755);

    const app = await mac.startApp();

    expect(await modeOf(join(mac.credentialRoot, "anthropic.bin"))).toBe(0o644);
    await expect(app.vault.readCredential("anthropic")).resolves.toBeUndefined();
    await expect(app.vault.readCredential("openai")).resolves.toBe("second-key");
    await expect(app.removeAll()).resolves.toMatchObject({ status: "reset" });
    await expect(app.save("anthropic", "new-key")).resolves.toMatchObject({ status: "configured" });
  });
});

posixDescribe("an old Telegram folder with the wrong mode", () => {
  it("does not lock the saved keys", async () => {
    const mac = await computerWithSavedKeys();
    await mkdir(mac.telegramRoot, { mode: 0o755 });
    await chmod(mac.telegramRoot, 0o755);
    await writeFile(join(mac.telegramRoot, "unknown.txt"), "unknown");

    const app = await mac.startApp();

    expect(app.backend).toBe("keychain");
    expect(await modeOf(mac.telegramRoot)).toBe(0o700);
    await expect(app.vault.readCredential("anthropic")).resolves.toBe("first-key");
    await expect(app.save("openai", "new-key")).resolves.toMatchObject({ status: "configured" });
    await expect(readFile(join(mac.telegramRoot, "unknown.txt"), "utf8")).resolves.toBe("unknown");
  });

  it("still locks them when a file is in its place", async () => {
    const mac = await computerWithSavedKeys();
    await writeFile(mac.telegramRoot, "not a folder", { mode: 0o644 });

    const app = await mac.startApp();

    expect(app.backend).toBe("refused");
    expect(await modeOf(mac.telegramRoot)).toBe(0o644);
  });
});
