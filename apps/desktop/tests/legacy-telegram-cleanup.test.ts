import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCredentialEnvelopeMutationLock,
  type SerializeCredentialEnvelopeMutation,
} from "../src/main/credential-envelope-lock.js";
import { prepareDesktopCredentialEncryption } from "../src/main/desktop-credential-encryption.js";
import { sealCredentialEnvelope } from "../src/main/keychain-credential-encryption.js";
import {
  KEYCHAIN_KEY_BYTES,
  KEYCHAIN_TEAM_IDENTIFIER,
  type KeychainBindingRequest,
  type KeychainBindingResponse,
} from "../src/main/keychain-binding.js";
import { removeLegacyTelegramFiles } from "../src/main/legacy-telegram-cleanup.js";
import {
  isLegacyTelegramHomeFile,
  legacyTelegramAppFile,
} from "../src/main/legacy-telegram-files.js";
import {
  cleanupInput,
  emptyFixture,
  PAIRED_LIST,
  pairedFixture,
  SELF_HOSTED_LIST,
  snapshot,
  writeAppFolder,
  writeAthleteData,
  writeBotFiles,
  writePrivateFile,
  type LegacyTelegramFixture,
} from "./helpers/legacy-telegram-home.js";

const posixIt = it.skipIf(process.platform === "win32");
const fixtures: LegacyTelegramFixture[] = [];
const closedFolders: string[] = [];

function track(fixture: LegacyTelegramFixture): LegacyTelegramFixture {
  fixtures.push(fixture);
  return fixture;
}

function closeFolder(path: string, mode: number): void {
  chmodSync(path, mode);
  closedFolders.push(path);
}

function openFolders(): void {
  for (const path of closedFolders.splice(0)) chmodSync(path, 0o700);
}

afterEach(() => {
  openFolders();
  for (const { base } of fixtures.splice(0)) rmSync(base, { recursive: true, force: true });
});

const listPath = ({ athleteHome }: LegacyTelegramFixture) =>
  join(athleteHome, "allowed-senders.json");
const markerPath = ({ athleteHome }: LegacyTelegramFixture) =>
  join(athleteHome, ".telegram-access-reset");

function setBackOneMinute(path: string): void {
  const aMinuteEarlier = statSync(path).mtimeMs / 1000 - 60;
  utimesSync(path, aMinuteEarlier, aMinuteEarlier);
}

function ourFilesAtHome({ athleteHome }: LegacyTelegramFixture): string[] {
  return readdirSync(athleteHome).filter(isLegacyTelegramHomeFile);
}

function athleteDataOf(fixture: LegacyTelegramFixture): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(snapshot(fixture.athleteHome)).filter(
      ([name]) =>
        !isLegacyTelegramHomeFile(name) &&
        name !== "allowed-senders.json" &&
        name !== ".telegram-access-reset",
    ),
  );
}

function expectAllGone(fixture: LegacyTelegramFixture): void {
  expect(existsSync(fixture.telegramRoot)).toBe(false);
  expect(ourFilesAtHome(fixture)).toEqual([]);
  expect(existsSync(markerPath(fixture))).toBe(false);
  expect(existsSync(listPath(fixture))).toBe(false);
}

function refused(): NodeJS.ErrnoException {
  return Object.assign(new Error("made up refusal"), { code: "EPERM" });
}

async function countDeletes(): Promise<number> {
  const unlinkFile = vi.fn(unlinkSync);
  await removeLegacyTelegramFiles(cleanupInput(track(pairedFixture()), { unlinkFile }));
  return unlinkFile.mock.calls.length;
}

describe("first start after the update", () => {
  it("deletes every saved Telegram file and nothing else, without a line in the log", async () => {
    const fixture = track(pairedFixture());
    const athleteData = athleteDataOf(fixture);
    const report = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { report }));

    expectAllGone(fixture);
    expect(athleteDataOf(fixture)).toEqual(athleteData);
    expect(report).not.toHaveBeenCalled();
  });

  it("deletes the token first, then the rest of the app folder, and the list of users last", async () => {
    const fixture = track(pairedFixture());
    const events: string[] = [];

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        platform: "darwin",
        unlinkFile: (path) => {
          events.push(`delete ${basename(path)}`);
          unlinkSync(path);
        },
        syncDirectory: async (root) => {
          events.push(`sync ${basename(root)}`);
        },
      }),
    );

    const appFolderSynced = events.indexOf("sync telegram-channel-v1");
    expect(events[0]).toBe("delete profile.bin");
    expect(
      events.slice(0, 3).map((event) => legacyTelegramAppFile(event.replace("delete ", ""))),
    ).toEqual(["token", "token", "token"]);
    expect(appFolderSynced).toBe(8);
    expect(events.slice(appFolderSynced + 1, -3).sort()).toEqual([
      "delete allowed-senders.json.tmp",
      "delete telegram-offsets.0123456789abcdef.json",
      "delete telegram-offsets.0123456789abcdef.json.tmp",
      "delete telegram-offsets.fedcba9876543210.json",
    ]);
    expect(events.slice(-3)).toEqual([
      "delete .telegram-access-reset",
      "sync athlete-home",
      "delete allowed-senders.json",
    ]);
  });

  it("takes the credential lock once and touches nothing before it has it", async () => {
    const fixture = track(pairedFixture());
    const before = snapshot(fixture.base);
    const lock = createCredentialEnvelopeMutationLock();
    let release = (): void => undefined;
    const held = lock(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const serialize = vi.fn(lock);

    const cleanup = removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        serializeEnvelopeMutation: serialize as SerializeCredentialEnvelopeMutation,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(snapshot(fixture.base)).toEqual(before);
    release();
    await held;
    await cleanup;

    expect(serialize).toHaveBeenCalledOnce();
    expectAllGone(fixture);
  });

  it("does the same on Windows without a folder sync", async () => {
    const fixture = track(pairedFixture());
    const syncDirectory = vi.fn(async () => undefined);

    await removeLegacyTelegramFiles(cleanupInput(fixture, { platform: "win32", syncDirectory }));

    expectAllGone(fixture);
    expect(syncDirectory).not.toHaveBeenCalled();
  });

  it("changes nothing on a second run", async () => {
    const fixture = track(pairedFixture());
    await removeLegacyTelegramFiles(cleanupInput(fixture));
    const cleaned = snapshot(fixture.base);
    const unlinkFile = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { unlinkFile }));

    expect(unlinkFile).not.toHaveBeenCalled();
    expect(snapshot(fixture.base)).toEqual(cleaned);
  });

  it("changes nothing on a computer that never had Telegram", async () => {
    const fixture = track(emptyFixture());
    writeAthleteData(fixture);
    const before = snapshot(fixture.base);
    const report = vi.fn();
    const unlinkFile = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { report, unlinkFile }));

    expect(snapshot(fixture.base)).toEqual(before);
    expect(unlinkFile).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it("deletes the sleep record of an athlete who never paired a bot", async () => {
    const fixture = track(emptyFixture());
    mkdirSync(fixture.telegramRoot, { mode: 0o700 });
    writePrivateFile(join(fixture.telegramRoot, "power-state.json"), "{}");

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(existsSync(fixture.telegramRoot)).toBe(false);
  });
});

describe("a cleanup that stops half-way", () => {
  it("finishes in the next start from every stop point", async () => {
    const deletes = await countDeletes();
    expect(deletes).toBe(14);
    for (let allowed = 0; allowed <= deletes; allowed += 1) {
      const fixture = track(pairedFixture());
      const athleteData = athleteDataOf(fixture);
      let done = 0;

      await removeLegacyTelegramFiles(
        cleanupInput(fixture, {
          unlinkFile: (path) => {
            if (done >= allowed) throw refused();
            unlinkSync(path);
            done += 1;
          },
        }),
      );
      const somethingLeft = ourFilesAtHome(fixture).length > 0 || existsSync(markerPath(fixture));
      if (somethingLeft) expect(existsSync(listPath(fixture)), `after ${allowed}`).toBe(true);

      await removeLegacyTelegramFiles(cleanupInput(fixture));
      expectAllGone(fixture);
      expect(athleteDataOf(fixture)).toEqual(athleteData);
    }
  });

  it("deletes all others when one file refuses, keeps the list, and finishes later", async () => {
    const deletes = await countDeletes();
    for (let refusedIndex = 0; refusedIndex < deletes; refusedIndex += 1) {
      const fixture = track(pairedFixture());
      const tried: string[] = [];
      const report = vi.fn();

      await removeLegacyTelegramFiles(
        cleanupInput(fixture, {
          report,
          unlinkFile: (path) => {
            tried.push(path);
            if (tried.length - 1 === refusedIndex) throw refused();
            unlinkSync(path);
          },
        }),
      );
      const refusedPath = tried[refusedIndex] ?? "";
      const inAppFolder = dirname(refusedPath) === fixture.telegramRoot;

      expect(existsSync(refusedPath)).toBe(true);
      expect(readdirSync(inAppFolder ? fixture.telegramRoot : fixture.athleteHome)).toContain(
        basename(refusedPath),
      );
      expect(existsSync(listPath(fixture))).toBe(!inAppFolder);
      expect(ourFilesAtHome(fixture).filter((name) => name !== basename(refusedPath))).toEqual([]);
      expect(report.mock.calls).toEqual([
        [`desktop-legacy-telegram-files left ${inAppFolder ? "app-folder" : "athlete-home"}`],
      ]);

      await removeLegacyTelegramFiles(cleanupInput(fixture));
      expectAllGone(fixture);
    }
  });

  it("keeps the app folder when it cannot be synced", async () => {
    const fixture = track(pairedFixture());

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        platform: "darwin",
        syncDirectory: async (root) => {
          if (root === fixture.telegramRoot) throw refused();
        },
      }),
    );

    expect(readdirSync(fixture.telegramRoot)).toEqual([]);
    expect(existsSync(listPath(fixture))).toBe(false);
  });

  it("keeps the list of users when the home cannot be synced", async () => {
    const fixture = track(pairedFixture());

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        platform: "darwin",
        syncDirectory: async (root) => {
          if (root === fixture.athleteHome) throw refused();
        },
      }),
    );

    expect(existsSync(fixture.telegramRoot)).toBe(false);
    expect(ourFilesAtHome(fixture)).toEqual([]);
    expect(existsSync(listPath(fixture))).toBe(true);
  });

  it("keeps the list of users when an old bot writes a file during the cleanup", async () => {
    const fixture = track(pairedFixture());
    const late = join(fixture.athleteHome, "telegram-offsets.0123456789abcdef.json");

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        unlinkFile: (path) => {
          unlinkSync(path);
          if (path === late) writePrivateFile(late, "late");
        },
      }),
    );

    expect(existsSync(late)).toBe(true);
    expect(existsSync(listPath(fixture))).toBe(true);
    await removeLegacyTelegramFiles(cleanupInput(fixture));
    expectAllGone(fixture);
  });
});

describe("a home that is not ours", () => {
  it.each([
    ["was written by a self-hosted bot", SELF_HOSTED_LIST],
    ["is broken", PAIRED_LIST.slice(0, -1)],
    ["is empty", ""],
    ["is larger than 1 MiB", PAIRED_LIST + " ".repeat(1_048_576)],
    ["is missing", undefined],
  ])("stays byte for byte when the list %s", async (_case, list) => {
    const fixture = track(emptyFixture());
    writeAppFolder(fixture);
    writeBotFiles(fixture, list);
    writeAthleteData(fixture);
    const before = snapshot(fixture.athleteHome);
    const report = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { report }));

    expect(snapshot(fixture.athleteHome)).toEqual(before);
    expect(existsSync(fixture.telegramRoot)).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });

  it("stays when the list is a folder", async () => {
    const fixture = track(emptyFixture());
    writeBotFiles(fixture);
    mkdirSync(listPath(fixture));
    const before = snapshot(fixture.athleteHome);

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(snapshot(fixture.athleteHome)).toEqual(before);
  });

  posixIt("stays when the list is a link or cannot be read", async () => {
    for (const makeList of [
      (fixture: LegacyTelegramFixture) => {
        const elsewhere = join(fixture.base, "elsewhere.json");
        writePrivateFile(elsewhere, PAIRED_LIST);
        symlinkSync(elsewhere, listPath(fixture));
      },
      (fixture: LegacyTelegramFixture) => {
        writeFileSync(listPath(fixture), PAIRED_LIST);
        chmodSync(listPath(fixture), 0o000);
      },
    ]) {
      const fixture = track(emptyFixture());
      writeBotFiles(fixture);
      makeList(fixture);
      const names = readdirSync(fixture.athleteHome);

      await removeLegacyTelegramFiles(cleanupInput(fixture));

      expect(readdirSync(fixture.athleteHome)).toEqual(names);
    }
  });

  it.each([
    [
      "replaced",
      (path: string) => {
        writePrivateFile(`${path}.new`, SELF_HOSTED_LIST);
        renameSync(`${path}.new`, path);
      },
    ],
    ["saved again with the same content", (path: string) => writePrivateFile(path, PAIRED_LIST)],
    ["deleted", (path: string) => unlinkSync(path)],
  ])("loses nothing more once the list is %s during the cleanup", async (_case, change) => {
    const deletes = 6;
    for (let changedAfter = 1; changedAfter < deletes; changedAfter += 1) {
      const fixture = track(emptyFixture());
      writeBotFiles(fixture, PAIRED_LIST);
      setBackOneMinute(listPath(fixture));
      let done = 0;
      let afterChange: Readonly<Record<string, string>> | undefined;

      await removeLegacyTelegramFiles(
        cleanupInput(fixture, {
          unlinkFile: (path) => {
            unlinkSync(path);
            done += 1;
            if (done !== changedAfter) return;
            change(listPath(fixture));
            afterChange = snapshot(fixture.athleteHome);
          },
        }),
      );

      expect(done).toBe(changedAfter);
      expect(snapshot(fixture.athleteHome)).toEqual(afterChange);
    }
  });
});

describe("odd entries", () => {
  it("leaves unknown names and folders with a known name in the app folder", async () => {
    const fixture = track(emptyFixture());
    mkdirSync(fixture.telegramRoot, { mode: 0o700 });
    writePrivateFile(join(fixture.telegramRoot, "power-state.json"), "{}");
    writePrivateFile(join(fixture.telegramRoot, "notes.txt"), "keep");
    mkdirSync(join(fixture.telegramRoot, "profile.bin"));
    writePrivateFile(join(fixture.telegramRoot, "profile.bin", "inside"), "keep");

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(readdirSync(fixture.telegramRoot).sort()).toEqual(["notes.txt", "profile.bin"]);
    expect(readdirSync(join(fixture.telegramRoot, "profile.bin"))).toEqual(["inside"]);
  });

  posixIt("deletes a link with a known name in the app folder but not its target", async () => {
    const fixture = track(emptyFixture());
    mkdirSync(fixture.telegramRoot, { mode: 0o700 });
    const target = join(fixture.base, "target");
    writePrivateFile(target, "keep");
    symlinkSync(target, join(fixture.telegramRoot, "profile.bin"));

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(existsSync(fixture.telegramRoot)).toBe(false);
    expect(readFileSync(target, "utf8")).toBe("keep");
  });

  posixIt("does not look through an app folder that is a link", async () => {
    const fixture = track(emptyFixture());
    const elsewhere = mkdtempSync(join(fixture.base, "elsewhere-"));
    writePrivateFile(join(elsewhere, "profile.bin"), "keep");
    symlinkSync(elsewhere, fixture.telegramRoot);
    const before = snapshot(fixture.base);

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(snapshot(fixture.base)).toEqual(before);
  });

  it("skips folders with a known name at home and still deletes the list", async () => {
    const fixture = track(emptyFixture());
    writeBotFiles(fixture, PAIRED_LIST);
    const folder = join(fixture.athleteHome, "telegram-offsets.aaaaaaaaaaaaaaaa.json");
    mkdirSync(folder);
    unlinkSync(markerPath(fixture));
    mkdirSync(markerPath(fixture));

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(readdirSync(fixture.athleteHome).sort()).toEqual([
      ".telegram-access-reset",
      basename(folder),
    ]);
  });

  posixIt("skips links with a known name at home and still deletes the list", async () => {
    const fixture = track(emptyFixture());
    writeBotFiles(fixture, PAIRED_LIST);
    const target = join(fixture.base, "target");
    writePrivateFile(target, "keep");
    const link = join(fixture.athleteHome, "telegram-offsets.aaaaaaaaaaaaaaaa.json");
    symlinkSync(target, link);

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(readdirSync(fixture.athleteHome)).toEqual([basename(link)]);
    expect(readFileSync(target, "utf8")).toBe("keep");
  });

  posixIt("never opens the folders with old chats", async () => {
    const fixture = track(pairedFixture());
    const chats = snapshot(join(fixture.athleteHome, "sessions"));
    const transcripts = snapshot(join(fixture.athleteHome, "transcripts"));
    closeFolder(join(fixture.athleteHome, "sessions"), 0o000);
    closeFolder(join(fixture.athleteHome, "transcripts"), 0o000);
    const report = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { report }));

    expect(report).not.toHaveBeenCalled();
    openFolders();
    expectAllGone(fixture);
    expect(snapshot(join(fixture.athleteHome, "sessions"))).toEqual(chats);
    expect(snapshot(join(fixture.athleteHome, "transcripts"))).toEqual(transcripts);
  });
});

describe("the start goes on when the cleanup fails", () => {
  it.each([
    [
      "every delete",
      {
        unlinkFile: () => {
          throw refused();
        },
      },
    ],
    [
      "every sync",
      {
        platform: "darwin" as const,
        syncDirectory: async () => {
          throw refused();
        },
      },
    ],
    [
      "the log",
      {
        report: () => {
          throw refused();
        },
        unlinkFile: () => {
          throw refused();
        },
      },
    ],
    [
      "the lock",
      {
        serializeEnvelopeMutation: async () => {
          throw refused();
        },
      },
    ],
    [
      "the lock at once",
      {
        serializeEnvelopeMutation: () => {
          throw refused();
        },
      },
    ],
  ])("survives a failure of %s", async (_case, overrides) => {
    const fixture = track(pairedFixture());

    await expect(
      removeLegacyTelegramFiles(cleanupInput(fixture, overrides)),
    ).resolves.toBeUndefined();

    expect(existsSync(listPath(fixture))).toBe(true);
    await removeLegacyTelegramFiles(cleanupInput(fixture));
    expectAllGone(fixture);
  });

  it("survives folders that are missing or are files", async () => {
    const fixture = track(emptyFixture());
    writePrivateFile(fixture.telegramRoot, "a file");
    const missingHome = { ...fixture, athleteHome: join(fixture.base, "missing") };

    await expect(removeLegacyTelegramFiles(cleanupInput(missingHome))).resolves.toBeUndefined();

    expect(readFileSync(fixture.telegramRoot, "utf8")).toBe("a file");
  });

  posixIt("still cleans the home when the app folder cannot be listed", async () => {
    const fixture = track(pairedFixture());
    closeFolder(fixture.telegramRoot, 0o000);
    const report = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { report }));

    expect(report.mock.calls).toEqual([["desktop-legacy-telegram-files left app-folder"]]);
    expect(ourFilesAtHome(fixture)).toEqual([]);
    expect(existsSync(listPath(fixture))).toBe(false);
    openFolders();
    await removeLegacyTelegramFiles(cleanupInput(fixture));
    expectAllGone(fixture);
  });

  posixIt("keeps the list of users when the home cannot be listed", async () => {
    const fixture = track(pairedFixture());
    closeFolder(fixture.athleteHome, 0o300);
    const report = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { report }));

    expect(report.mock.calls).toEqual([["desktop-legacy-telegram-files left athlete-home"]]);
    expect(existsSync(listPath(fixture))).toBe(true);
    expect(existsSync(markerPath(fixture))).toBe(true);
    openFolders();
    await removeLegacyTelegramFiles(cleanupInput(fixture));
    expectAllGone(fixture);
  });
});

describe("the saved AI and intervals.icu keys", () => {
  const KEY = randomBytes(KEYCHAIN_KEY_BYTES);

  function keychain() {
    const requests: KeychainBindingRequest["op"][] = [];
    const answers: Partial<Record<KeychainBindingRequest["op"], () => KeychainBindingResponse>> = {
      probe: () => ({ ok: true, op: "probe", teamIdentifier: KEYCHAIN_TEAM_IDENTIFIER }),
      "retry-created-key-rollback": () => ({ ok: true, op: "retry-created-key-rollback" }),
      "read-key": () => ({ ok: true, op: "read-key", key: Buffer.from(KEY) }),
      "delete-key": () => ({ ok: true, op: "delete-key", deleted: true }),
    };
    return {
      requests,
      send: async (request: KeychainBindingRequest): Promise<KeychainBindingResponse> => {
        requests.push(request.op);
        return answers[request.op]?.() ?? { ok: false, code: "unknown" };
      },
    };
  }

  async function startAfterCleanup(
    fixture: LegacyTelegramFixture,
    unlinkFile?: (path: string) => void,
  ) {
    const credentialRoot = join(fixture.base, "credentials-v1");
    const serializeEnvelopeMutation = createCredentialEnvelopeMutationLock();
    const transport = keychain();
    await removeLegacyTelegramFiles(
      cleanupInput(fixture, { serializeEnvelopeMutation, unlinkFile }),
    );
    const prepared = await prepareDesktopCredentialEncryption({
      credentialRoot,
      telegramRoot: fixture.telegramRoot,
      createTransport: () => transport,
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: () => Buffer.alloc(0),
        decryptString: () => "",
      },
      location: {
        platform: "darwin",
        packaged: true,
        resourcesPath: "/Applications/Enduragent.app/Contents/Resources",
        applicationPath: "/Applications/Enduragent.app/Contents/Resources/app.asar",
      },
      serializeEnvelopeMutation,
    });
    return { credentialRoot, prepared, transport };
  }

  function saveToken(fixture: LegacyTelegramFixture): void {
    writeFileSync(
      join(fixture.telegramRoot, "profile.bin"),
      sealCredentialEnvelope(KEY, "made-up-token"),
      { mode: 0o600 },
    );
  }

  posixIt("still open after the cleanup, and the Keychain key stays", async () => {
    const fixture = track(pairedFixture());
    saveToken(fixture);
    const root = join(fixture.base, "credentials-v1");
    mkdirSync(root, { mode: 0o700 });
    for (const slot of ["anthropic", "intervals-icu"]) {
      writeFileSync(join(root, `${slot}.bin`), sealCredentialEnvelope(KEY, `made-up-${slot}`), {
        mode: 0o600,
      });
    }

    const { prepared, transport } = await startAfterCleanup(fixture);

    expect(prepared.selection.status).toBe("keychain");
    for (const slot of ["anthropic", "intervals-icu"]) {
      expect(prepared.encryption.decryptString(readFileSync(join(root, `${slot}.bin`)))).toBe(
        `made-up-${slot}`,
      );
    }
    expect(transport.requests).not.toContain("delete-key");
  });

  posixIt("retire the Keychain key in the same start when only the bot used it", async () => {
    const fixture = track(pairedFixture());
    saveToken(fixture);

    const { prepared, transport } = await startAfterCleanup(fixture);

    expect(prepared.selection.status).toBe("keychain");
    expect(transport.requests).toContain("delete-key");
  });

  posixIt("keep the Keychain key while a token file could not be deleted", async () => {
    const fixture = track(pairedFixture());
    saveToken(fixture);

    const { prepared, transport } = await startAfterCleanup(fixture, (path) => {
      if (basename(path) === "profile.bin") throw refused();
      unlinkSync(path);
    });

    expect(prepared.selection.status).toBe("keychain");
    expect(transport.requests).not.toContain("delete-key");
    expect(
      prepared.encryption.decryptString(readFileSync(join(fixture.telegramRoot, "profile.bin"))),
    ).toBe("made-up-token");
  });
});
