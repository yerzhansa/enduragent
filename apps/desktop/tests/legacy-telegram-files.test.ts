import { describe, expect, it } from "vitest";
import { scanCredentialEnvelopes } from "../src/main/credential-envelope-inventory.js";
import {
  isDesktopSendersList,
  isLegacyTelegramHomeFile,
  legacyTelegramAppFile,
} from "../src/main/legacy-telegram-files.js";

const CREDENTIAL_ROOT = "/synthetic/credentials-v1";
const TELEGRAM_ROOT = "/synthetic/telegram-channel-v1";
const LONGEST_ID = "a".repeat(128);

const TOKEN_NAMES = [
  "profile.bin",
  ".profile.bin.a.tmp",
  ".profile.bin.A-1.deleted",
  `.profile.bin.${LONGEST_ID}.tmp`,
];

const STATE_NAMES = [
  "desired-state.json",
  ".desired-state.json.x.tmp",
  ".desired-state.json.x.deleted",
  "power-state.json",
  ".power-state.json.x.tmp",
];

const UNKNOWN_NAMES = [
  ".power-state.json.x.deleted",
  "profile.bin.tmp",
  ".profile.bin.tmp",
  ".profile.bin..tmp",
  `.profile.bin.${LONGEST_ID}a.tmp`,
  ".profile.bin.a.b.tmp",
  ".profile.bin.a.TMP",
  "PROFILE.BIN",
  "notes.txt",
  "allowed-senders.json",
];

async function classifyInInventory(name: string): Promise<"blocker" | "skipped" | "unexplained"> {
  const inventory = await scanCredentialEnvelopes({
    credentialRoot: CREDENTIAL_ROOT,
    telegramRoot: TELEGRAM_ROOT,
    readEnvelopeDirectory: async (root) => (root === TELEGRAM_ROOT ? [name] : []),
    inspectEnvelopeTarget: async (target) =>
      target.root === TELEGRAM_ROOT && target.fileName === name
        ? { status: "readable", contents: Buffer.from("synthetic") }
        : { status: "missing" },
  });
  const blockers = inventory.deletionBlockers.map(({ fileName }) => fileName);
  const unexplained = inventory.unexplainedDeletionBlockers.map(({ fileName }) => fileName);
  if (blockers.includes(name)) return "blocker";
  if (unexplained.includes(name)) return "unexplained";
  return "skipped";
}

const SENDERS_LIST = {
  version: 1,
  dmPolicy: "allowlist",
  allowFrom: ["100200300"],
  primaryOperator: "100200300",
  capturedAt: "2026-12-01T00:00:00.000Z",
  addedAt: { "100200300": "2026-12-01T00:00:00.000Z" },
  desktopBotId: "700800900",
};

function isDesktopList(list: unknown): boolean {
  return isDesktopSendersList(Buffer.from(JSON.stringify(list)));
}

describe("names in the old Telegram folder", () => {
  it.each(TOKEN_NAMES)("knows %s as the token", (name) => {
    expect(legacyTelegramAppFile(name)).toBe("token");
  });

  it.each(STATE_NAMES)("knows %s as state", (name) => {
    expect(legacyTelegramAppFile(name)).toBe("state");
  });

  it.each(UNKNOWN_NAMES)("does not know %s", (name) => {
    expect(legacyTelegramAppFile(name)).toBeUndefined();
  });
});

describe("names in the athlete home", () => {
  it.each([
    "telegram-offsets.0123456789abcdef.json",
    "telegram-offsets.0123456789abcdef.json.tmp",
    "allowed-senders.json.tmp",
  ])("knows %s", (name) => {
    expect(isLegacyTelegramHomeFile(name)).toBe(true);
  });

  it.each([
    "allowed-senders.json",
    ".telegram-access-reset",
    ".allowed-senders.lock",
    "telegram-offsets.json",
    "telegram-offsets.0123456789ABCDEF.json",
    "telegram-offsets.0123456789abcde.json",
    "telegram-offsets.0123456789abcdef0.json",
    "telegram-offsets.0123456789abcdef.json.tmp.1",
    "telegram-offsets.0123456789abcdef.json.bak",
    "my-telegram-offsets.0123456789abcdef.json",
    "sessions",
    "transcripts",
  ])("leaves %s alone", (name) => {
    expect(isLegacyTelegramHomeFile(name)).toBe(false);
  });
});

describe("list of allowed Telegram users", () => {
  it("is ours when it names the bot that the desktop app paired", () => {
    expect(isDesktopList(SENDERS_LIST)).toBe(true);
    expect(isDesktopList({ ...SENDERS_LIST, addedLater: { by: "another version" } })).toBe(true);
    expect(isDesktopList({ ...SENDERS_LIST, allowFrom: [100200300, "not an id"] })).toBe(true);
    expect(
      isDesktopList({ version: 1, dmPolicy: "pairing", allowFrom: [], desktopBotId: "700800900" }),
    ).toBe(true);
  });

  it.each([
    ["no bot id", { ...SENDERS_LIST, desktopBotId: undefined }],
    ["an empty bot id", { ...SENDERS_LIST, desktopBotId: null }],
    ["a bot id as a number", { ...SENDERS_LIST, desktopBotId: 700800900 }],
    ["a bot id with letters", { ...SENDERS_LIST, desktopBotId: "bot700800900" }],
    ["another version", { ...SENDERS_LIST, version: 2 }],
    ["an unknown policy", { ...SENDERS_LIST, dmPolicy: "open" }],
    ["an allowlist without a valid user", { ...SENDERS_LIST, allowFrom: ["not an id"] }],
    ["a broken operator", { ...SENDERS_LIST, primaryOperator: "me" }],
    ["a broken time", { ...SENDERS_LIST, addedAt: { "100200300": 5 } }],
    ["an array", [SENDERS_LIST]],
    ["nothing", null],
  ])("is not ours with %s", (_reason, list) => {
    expect(isDesktopList(list)).toBe(false);
  });

  it("is not ours when the file is broken", () => {
    const text = JSON.stringify(SENDERS_LIST);
    expect(isDesktopSendersList(Buffer.from(text.slice(0, -1)))).toBe(false);
    expect(isDesktopSendersList(Buffer.from(`\uFEFF${text}`))).toBe(false);
    expect(
      isDesktopSendersList(Buffer.concat([Buffer.from(text.slice(0, -1)), Buffer.from([0xff])])),
    ).toBe(false);
    expect(isDesktopSendersList(Buffer.alloc(0))).toBe(false);
  });
});

describe("credential inventory of the old Telegram folder", () => {
  it.each(TOKEN_NAMES)("counts %s as a saved credential", async (name) => {
    await expect(classifyInInventory(name)).resolves.toBe("blocker");
  });

  it.each(STATE_NAMES)("skips %s", async (name) => {
    await expect(classifyInInventory(name)).resolves.toBe("skipped");
  });

  it.each(UNKNOWN_NAMES)("cannot explain %s", async (name) => {
    await expect(classifyInInventory(name)).resolves.toBe("unexplained");
  });
});
