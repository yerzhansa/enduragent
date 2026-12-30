import { chmod, lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readCredentialRecoveryStatus } from "../src/main/credential-recovery-status.js";
import { unusableKeyFolderFinder } from "../src/main/unusable-key-folder.js";
import {
  BAD_FOLDERS,
  keyFolderComputer,
  putBadFolder,
  removeKeyFolderComputers,
  renameAway,
} from "./helpers/key-folder-app.js";

type App = Awaited<ReturnType<Awaited<ReturnType<typeof keyFolderComputer>>["startApp"]>>;

const posixDescribe = describe.skipIf(process.platform === "win32");
const SAVED = { status: "configured" };

afterEach(async () => {
  vi.restoreAllMocks();
  await removeKeyFolderComputers();
});

const PLACES: readonly {
  readonly place: string;
  readonly use: (app: App) => Promise<unknown>;
  readonly names: (folder: string) => object;
}[] = [
  {
    place: "the row at the start",
    use: (app) => app.recovery(),
    names: (folder) => ({ state: "unavailable", folder }),
  },
  {
    place: "saving a key",
    use: (app) => app.saveKey(),
    names: (reason) => ({ slot: "anthropic", status: "refused", reason }),
  },
  {
    place: "the Intervals.icu sign-in",
    use: (app) => app.signInIntervals(),
    names: (reason) => ({
      outcome: "refused",
      reason,
      current: expect.objectContaining({ slot: "intervals-icu" }),
    }),
  },
  {
    place: "the OpenRouter sign-in",
    use: (app) => app.signInOpenRouter(),
    names: (reason) => ({ status: "refused", operationId: "synthetic-operation", reason }),
  },
  {
    place: "Remove all credentials",
    use: (app) => app.removeAll(),
    names: (reason) => ({ status: "refused", reason }),
  },
];

posixDescribe("a key folder that the app cannot use at the start", () => {
  describe.each(BAD_FOLDERS)("%s", (kind) => {
    it.each(PLACES)("is named by $place", async ({ use, names }) => {
      const mac = await keyFolderComputer();
      await putBadFolder(kind, mac.credentialRoot);
      const app = await mac.startApp();

      await expect(use(app)).resolves.toEqual(names("key-folder-unusable"));
    });

    it.each(PLACES)("names the old Telegram folder instead in $place", async ({ use, names }) => {
      const mac = await keyFolderComputer();
      await putBadFolder(kind, mac.telegramRoot);
      const app = await mac.startApp();

      await expect(use(app)).resolves.toEqual(names("telegram-folder-unusable"));
    });
  });

  it("saves a key after the folder is renamed and the app starts again", async () => {
    const mac = await keyFolderComputer();
    await putBadFolder("a folder that cannot be read", mac.credentialRoot);
    await mac.startApp();
    await renameAway(mac.credentialRoot);

    const app = await mac.startApp();

    await expect(app.saveKey()).resolves.toMatchObject(SAVED);
    await expect(app.recovery()).resolves.toEqual({ state: "ready", unverifiedEnvelopes: 0 });
  });

  it("opens the saved keys again after the old Telegram folder is renamed and the app starts again", async () => {
    const mac = await keyFolderComputer();
    await expect((await mac.startApp()).saveKey()).resolves.toMatchObject(SAVED);
    await putBadFolder("a link", mac.telegramRoot);
    const locked = await mac.startApp();
    await expect(locked.recovery()).resolves.toMatchObject({ folder: "telegram-folder-unusable" });
    await expect(locked.vault.readCredential("anthropic")).resolves.toBeUndefined();
    await renameAway(mac.telegramRoot);

    const app = await mac.startApp();

    await expect(app.recovery()).resolves.toEqual({ state: "ready", unverifiedEnvelopes: 0 });
    await expect(app.vault.readCredential("anthropic")).resolves.toBe("synthetic-key");
    await expect(lstat(mac.telegramRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

posixDescribe("a key folder that becomes unusable while the app runs", () => {
  it.each(BAD_FOLDERS)("is named by Delete, saving and Remove all: %s", async (kind) => {
    const mac = await keyFolderComputer();
    const app = await mac.startApp();
    await expect(app.saveKey()).resolves.toMatchObject(SAVED);
    await putBadFolder(kind, mac.credentialRoot);

    const reason = "key-folder-unusable";
    await expect(app.deleteKey()).resolves.toEqual({
      credential: "anthropic",
      status: "refused",
      reason,
    });
    await expect(app.recovery()).resolves.toEqual({ state: "unavailable", folder: reason });
    await expect(app.saveKey()).resolves.toMatchObject({ status: "refused", reason });
    await expect(app.removeAll()).resolves.toEqual({ status: "refused", reason });
  });

  it("names the old Telegram folder in Delete when that one locks the saved key", async () => {
    const mac = await keyFolderComputer();
    const app = await mac.startApp();
    await expect(app.saveKey()).resolves.toMatchObject(SAVED);
    await putBadFolder("a link", mac.telegramRoot);
    await app.recovery();

    await expect(app.deleteKey()).resolves.toMatchObject({
      status: "refused",
      reason: "telegram-folder-unusable",
    });
  });
});

posixDescribe("a failure that no folder caused", () => {
  it("keeps the answers of a locked Keychain", async () => {
    const mac = await keyFolderComputer();
    await writeFile(mac.lockMarkerPath, "locked");
    const app = await mac.startApp();

    await expect(app.recovery()).resolves.toEqual({ state: "locked" });
    const reason = "encryption-unavailable";
    await expect(app.saveKey()).resolves.toMatchObject({ status: "refused", reason });
    await expect(app.signInIntervals()).resolves.toMatchObject({ outcome: "refused", reason });
    await expect(app.signInOpenRouter()).resolves.toMatchObject({ reason: "not-saved" });
  });

  it("keeps the answer of a Keychain that was locked before the folder turned bad", async () => {
    const mac = await keyFolderComputer();
    await writeFile(mac.lockMarkerPath, "locked");
    const app = await mac.startApp();
    await putBadFolder("a link", mac.credentialRoot);

    await expect(app.recovery()).resolves.toEqual({ state: "locked" });
  });

  it("keeps the answer about a key that is not valid, also when the folder is bad", async () => {
    const mac = await keyFolderComputer();
    await putBadFolder("a link", mac.credentialRoot);
    const app = await mac.startApp();

    await expect(app.vault.writeCredential({ slot: "anthropic", value: " " })).resolves.toEqual({
      slot: "anthropic",
      status: "refused",
      reason: "invalid-input",
    });
  });

  it("keeps the answer when only the file of one key is wrong", async () => {
    const mac = await keyFolderComputer();
    await mkdir(join(mac.credentialRoot, "anthropic.bin"), { recursive: true });
    await chmod(mac.credentialRoot, 0o700);
    const app = await mac.startApp();

    await expect(app.saveKey()).resolves.toMatchObject({ reason: "storage-failed" });
    await expect(app.deleteKey()).resolves.toMatchObject({ reason: "storage-failed" });
  });

  it("keeps the answer when the key to delete is not saved", async () => {
    const mac = await keyFolderComputer();
    await putBadFolder("a link", mac.telegramRoot);
    const app = await mac.startApp();

    await expect(app.deleteKey()).resolves.toMatchObject({ reason: "not-found" });
  });

  it("does not ask to rename the athlete's own folder when a restart repairs its mode", async () => {
    const mac = await keyFolderComputer();
    const app = await mac.startApp();
    await expect(app.saveKey()).resolves.toMatchObject(SAVED);
    await chmod(mac.credentialRoot, 0o755);

    await expect(app.saveKey()).resolves.toMatchObject({ reason: "storage-failed" });
    await expect(app.recovery()).resolves.toEqual({ state: "unavailable" });
    const restarted = await mac.startApp();
    await expect(restarted.saveKey()).resolves.toMatchObject(SAVED);
  });

  it("finds nothing wrong with folders that are missing or good", async () => {
    const mac = await keyFolderComputer();
    const find = unusableKeyFolderFinder(mac, "darwin");
    await expect(find()).resolves.toBeNull();
    await mkdir(mac.credentialRoot, { mode: 0o700 });
    await mkdir(mac.telegramRoot, { mode: 0o700 });
    await expect(find()).resolves.toBeNull();
  });

  it("does not blame the key folder when the folder above it is closed", async () => {
    const mac = await keyFolderComputer();
    const find = unusableKeyFolderFinder(mac, "darwin");
    await mkdir(mac.credentialRoot, { mode: 0o700 });
    await chmod(mac.base, 0o000);

    await expect(find()).resolves.toBeNull();
  });
});

posixDescribe("a bad key folder on Windows", () => {
  it.each(["a link", "a file"] as const)(
    "keeps the old answer in every place, because the app does not know its real path: %s",
    async (kind) => {
      const pc = await keyFolderComputer("win32");
      await expect((await pc.startApp()).saveKey()).resolves.toMatchObject(SAVED);
      await putBadFolder(kind, pc.credentialRoot);
      const app = await pc.startApp();

      const reason = "storage-failed";
      expect({
        start: await app.recovery(),
        save: await app.saveKey(),
        intervals: await app.signInIntervals(),
        openRouter: await app.signInOpenRouter(),
        delete: await app.deleteKey(),
        removeAll: await app.removeAll(),
      }).toMatchObject({
        start: { state: "ready", unverifiedEnvelopes: 0 },
        save: { status: "refused", reason },
        intervals: { outcome: "refused", reason },
        openRouter: { status: "refused", reason: "not-saved" },
        delete: { status: "refused", reason },
        removeAll: { status: "refused", reason },
      });
    },
  );

  it("keeps the old answer of Remove all when the old Telegram folder is bad", async () => {
    const pc = await keyFolderComputer("win32");
    await putBadFolder("a link", pc.telegramRoot);
    const app = await pc.startApp();

    await expect(app.saveKey()).resolves.toMatchObject(SAVED);
    await expect(app.removeAll()).resolves.toEqual({ status: "refused", reason: "storage-failed" });
  });
});

posixDescribe("a bad key folder on Linux", () => {
  it("is named at the start, where the old Telegram folder does not lock the saved keys", async () => {
    const computer = await keyFolderComputer();
    const encryption = {
      credentialRecoverySnapshot: async () => ({
        selection: { status: "safe-storage" as const },
        unverifiedEnvelopes: 0,
      }),
    };
    const start = () =>
      readCredentialRecoveryStatus(encryption as never, unusableKeyFolderFinder(computer, "linux"));
    await putBadFolder("a link", computer.telegramRoot);
    await expect(start()).resolves.toEqual({ state: "ready", unverifiedEnvelopes: 0 });
    await putBadFolder("a link", computer.credentialRoot);
    await expect(start()).resolves.toEqual({
      state: "unavailable",
      folder: "key-folder-unusable",
    });
  });
});
