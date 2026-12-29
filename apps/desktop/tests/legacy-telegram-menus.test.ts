import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { removeLegacyTelegramFiles } from "../src/main/legacy-telegram-cleanup.js";
import {
  cleanupInput,
  emptyFixture,
  PAIRED_LIST,
  pairedFixture,
  SELF_HOSTED_LIST,
  snapshot,
  writeBotFiles,
  writePrivateFile,
  type LegacyTelegramFixture,
} from "./helpers/legacy-telegram-home.js";

const DELETES = 22;
const posixIt = it.skipIf(process.platform === "win32");
const BOT_FOLDER = "ab".repeat(32);
const OTHER_BOT_FOLDER = "12".repeat(32);
const SESSION_FILES = [
  "usage-session-telegram-desktop.json",
  "usage-session-telegram-desktop.json.tmp.0a1b2c3d",
];
const fixtures: LegacyTelegramFixture[] = [];

function track(fixture: LegacyTelegramFixture): LegacyTelegramFixture {
  fixtures.push(fixture);
  return fixture;
}

afterEach(() => {
  for (const { base } of fixtures.splice(0)) rmSync(base, { recursive: true, force: true });
});

const menusPath = ({ athleteHome }: LegacyTelegramFixture) =>
  join(athleteHome, "telegram-command-menus");
const listPath = ({ athleteHome }: LegacyTelegramFixture) =>
  join(athleteHome, "allowed-senders.json");

function writeMenus(fixture: LegacyTelegramFixture): void {
  for (const folder of [BOT_FOLDER, OTHER_BOT_FOLDER]) {
    mkdirSync(join(menusPath(fixture), folder), { recursive: true });
    for (const name of ["default.sha256", "de.sha256", "chat-100200300.sha256"]) {
      writePrivateFile(join(menusPath(fixture), folder, name), `made up ${name}`);
    }
  }
  for (const name of SESSION_FILES) writePrivateFile(join(fixture.athleteHome, name), "{}");
}

function pairedWithMenus(): LegacyTelegramFixture {
  const fixture = track(pairedFixture());
  writeMenus(fixture);
  writePrivateFile(join(fixture.athleteHome, "usage-session-desktop.json"), "{}");
  return fixture;
}

function menuFilesLeft(fixture: LegacyTelegramFixture): string[] {
  return Object.keys(snapshot(fixture.athleteHome)).filter(
    (name) => name.endsWith(".sha256") || name.startsWith("usage-session-telegram-desktop"),
  );
}

function refused(): NodeJS.ErrnoException {
  return Object.assign(new Error("made up refusal"), { code: "EPERM" });
}

describe("command menus and usage session of the old bot", () => {
  it("go with the rest, and the desktop usage session stays", async () => {
    const fixture = pairedWithMenus();
    const report = vi.fn();

    await removeLegacyTelegramFiles(cleanupInput(fixture, { report }));

    expect(existsSync(menusPath(fixture))).toBe(false);
    expect(menuFilesLeft(fixture)).toEqual([]);
    expect(existsSync(listPath(fixture))).toBe(false);
    expect(readdirSync(fixture.athleteHome)).toContain("usage-session-desktop.json");
    expect(report).not.toHaveBeenCalled();
  });

  it("stay byte for byte in a home that is not ours", async () => {
    const fixture = track(emptyFixture());
    writeBotFiles(fixture, SELF_HOSTED_LIST);
    writeMenus(fixture);
    const before = snapshot(fixture.athleteHome);

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(snapshot(fixture.athleteHome)).toEqual(before);
  });

  it("take 22 deletes, one for each stop point below", async () => {
    const unlinkFile = vi.fn(unlinkSync);
    await removeLegacyTelegramFiles(cleanupInput(pairedWithMenus(), { unlinkFile }));
    expect(unlinkFile).toHaveBeenCalledTimes(DELETES);
  });

  it.each(Array.from({ length: DELETES + 1 }, (_, allowed) => allowed))(
    "go in the next start after a stop at delete %i, with the list next to them until then",
    async (allowed) => {
      const fixture = pairedWithMenus();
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
      expect(menuFilesLeft(fixture).length > 0 && !existsSync(listPath(fixture))).toBe(false);

      await removeLegacyTelegramFiles(cleanupInput(fixture));
      expect(existsSync(menusPath(fixture))).toBe(false);
      expect(menuFilesLeft(fixture)).toEqual([]);
      expect(existsSync(listPath(fixture))).toBe(false);
    },
  );

  it("leave a folder with an unknown file, and the list still goes", async () => {
    const fixture = pairedWithMenus();
    const unknown = [
      join(BOT_FOLDER, "notes.txt"),
      join(BOT_FOLDER, "chat--100.sha256"),
      "default.sha256",
    ];
    for (const name of unknown) writePrivateFile(join(menusPath(fixture), name), "keep");
    mkdirSync(join(menusPath(fixture), "not-a-bot"));
    writePrivateFile(join(menusPath(fixture), "not-a-bot", "default.sha256"), "keep");
    const synced: string[] = [];

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        platform: "darwin",
        syncDirectory: async (root) => {
          synced.push(basename(root));
        },
      }),
    );

    expect(Object.keys(snapshot(menusPath(fixture))).sort()).toEqual(
      ["/", `${BOT_FOLDER}/`, "not-a-bot/", join("not-a-bot", "default.sha256"), ...unknown].sort(),
    );
    expect(existsSync(listPath(fixture))).toBe(false);
    expect(synced).toEqual([
      "telegram-channel-v1",
      BOT_FOLDER,
      "telegram-command-menus",
      "athlete-home",
    ]);
  });

  it("keep the list when a menu folder that stays cannot be synced", async () => {
    const fixture = pairedWithMenus();
    writePrivateFile(join(menusPath(fixture), BOT_FOLDER, "notes.txt"), "keep");

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        platform: "darwin",
        syncDirectory: async (root) => {
          if (basename(root) === BOT_FOLDER) throw refused();
        },
      }),
    );

    expect(menuFilesLeft(fixture)).toEqual([]);
    expect(existsSync(listPath(fixture))).toBe(true);
  });

  it("keep their empty folders once the list is replaced during the cleanup", async () => {
    const fixture = pairedWithMenus();
    let afterChange: Readonly<Record<string, string>> | undefined;

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, {
        unlinkFile: (path) => {
          unlinkSync(path);
          if (menuFilesLeft(fixture).length > 0) return;
          writePrivateFile(listPath(fixture), SELF_HOSTED_LIST);
          afterChange = snapshot(fixture.athleteHome);
        },
      }),
    );

    expect(readdirSync(menusPath(fixture)).sort()).toEqual([OTHER_BOT_FOLDER, BOT_FOLDER]);
    expect(snapshot(fixture.athleteHome)).toEqual(afterChange);
  });

  posixIt("are not looked for behind links", async () => {
    const fixture = track(emptyFixture());
    writeBotFiles(fixture, PAIRED_LIST);
    const elsewhere = join(fixture.base, "elsewhere");
    mkdirSync(elsewhere);
    writePrivateFile(join(elsewhere, "default.sha256"), "keep");
    mkdirSync(menusPath(fixture));
    symlinkSync(elsewhere, join(menusPath(fixture), BOT_FOLDER));

    await removeLegacyTelegramFiles(cleanupInput(fixture));

    expect(readFileSync(join(elsewhere, "default.sha256"), "utf8")).toBe("keep");
    expect(readdirSync(menusPath(fixture))).toEqual([BOT_FOLDER]);
    expect(existsSync(listPath(fixture))).toBe(false);
  });

  posixIt("keep the list while a menu folder cannot be listed", async () => {
    const fixture = pairedWithMenus();
    const closed = join(menusPath(fixture), BOT_FOLDER);
    chmodSync(closed, 0o300);

    await removeLegacyTelegramFiles(
      cleanupInput(fixture, { syncDirectory: async () => undefined }),
    );

    chmodSync(closed, 0o700);
    expect(readdirSync(closed)).toHaveLength(3);
    expect(existsSync(join(menusPath(fixture), OTHER_BOT_FOLDER))).toBe(false);
    expect(existsSync(join(fixture.athleteHome, "allowed-senders.json.tmp"))).toBe(false);
    expect(existsSync(listPath(fixture))).toBe(true);
  });
});
