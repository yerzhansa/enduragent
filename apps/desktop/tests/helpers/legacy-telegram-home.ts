import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createCredentialEnvelopeMutationLock } from "../../src/main/credential-envelope-lock.js";
import type { CredentialEncryptionPort } from "../../src/main/credential-vault.js";
import type { LegacyTelegramCleanupInput } from "../../src/main/legacy-telegram-cleanup.js";

export const PAIRED_LIST = JSON.stringify({
  version: 1,
  dmPolicy: "allowlist",
  allowFrom: ["100200300"],
  primaryOperator: "100200300",
  capturedAt: "2026-12-01T00:00:00.000Z",
  addedAt: { "100200300": "2026-12-01T00:00:00.000Z" },
  desktopBotId: "700800900",
});

export const SELF_HOSTED_LIST = JSON.stringify({
  version: 1,
  dmPolicy: "allowlist",
  allowFrom: ["400500600"],
  primaryOperator: "400500600",
  capturedAt: null,
  addedAt: {},
});

const APP_FOLDER_FILES = [
  "profile.bin",
  ".profile.bin.1a.tmp",
  ".profile.bin.2b.deleted",
  "desired-state.json",
  ".desired-state.json.3c.tmp",
  ".desired-state.json.4d.deleted",
  "power-state.json",
  ".power-state.json.5e.tmp",
];

const BOT_HOME_FILES = [
  "telegram-offsets.0123456789abcdef.json",
  "telegram-offsets.0123456789abcdef.json.tmp",
  "telegram-offsets.fedcba9876543210.json",
  "allowed-senders.json.tmp",
];

export interface LegacyTelegramFixture {
  readonly base: string;
  readonly telegramRoot: string;
  readonly athleteHome: string;
}

export function writePrivateFile(path: string, contents: string): void {
  writeFileSync(path, contents, { mode: 0o600 });
}

export function writeSealedToken(
  telegramRoot: string,
  encryption: Pick<CredentialEncryptionPort, "encryptString">,
): void {
  mkdirSync(telegramRoot, { recursive: true, mode: 0o700 });
  const profile = JSON.stringify({ schemaVersion: 1, token: "700800900:made-up" });
  writeFileSync(join(telegramRoot, "profile.bin"), encryption.encryptString(profile), {
    mode: 0o600,
  });
}

export function writeAppFolder({ telegramRoot }: LegacyTelegramFixture): void {
  mkdirSync(telegramRoot, { mode: 0o700 });
  for (const name of APP_FOLDER_FILES)
    writePrivateFile(join(telegramRoot, name), `made up ${name}`);
}

export function writeBotFiles({ athleteHome }: LegacyTelegramFixture, list?: string): void {
  for (const name of BOT_HOME_FILES) writePrivateFile(join(athleteHome, name), `made up ${name}`);
  writePrivateFile(join(athleteHome, ".telegram-access-reset"), "reset\n");
  if (list !== undefined) writePrivateFile(join(athleteHome, "allowed-senders.json"), list);
}

export function writeAthleteData({ athleteHome }: LegacyTelegramFixture): void {
  for (const folder of ["sessions", "transcripts", "config"]) {
    mkdirSync(join(athleteHome, folder), { mode: 0o700 });
  }
  writePrivateFile(join(athleteHome, "sessions", "telegram_100200300.json"), "old chat");
  writePrivateFile(join(athleteHome, "sessions", "telegram-offsets.0123456789abcdef.json"), "chat");
  writePrivateFile(join(athleteHome, "transcripts", "telegram_100200300.jsonl"), "old chat");
  writePrivateFile(join(athleteHome, "config", "config.yaml"), "language: en\n");
  writePrivateFile(join(athleteHome, "telegram-offsets.json"), "not a name of ours");
}

export function emptyFixture(): LegacyTelegramFixture {
  const base = mkdtempSync(join(realpathSync(tmpdir()), "legacy-telegram-"));
  const athleteHome = join(base, "athlete-home");
  mkdirSync(athleteHome, { mode: 0o700 });
  return { base, telegramRoot: join(base, "telegram-channel-v1"), athleteHome };
}

export function pairedFixture(): LegacyTelegramFixture {
  const fixture = emptyFixture();
  writeAppFolder(fixture);
  writeBotFiles(fixture, PAIRED_LIST);
  writeAthleteData(fixture);
  return fixture;
}

export function cleanupInput(
  { telegramRoot, athleteHome }: Pick<LegacyTelegramFixture, "telegramRoot" | "athleteHome">,
  overrides: Partial<LegacyTelegramCleanupInput> = {},
): LegacyTelegramCleanupInput {
  return {
    telegramRoot,
    athleteHome,
    serializeEnvelopeMutation: createCredentialEnvelopeMutationLock(),
    report: () => undefined,
    ...overrides,
  };
}

export function snapshot(root: string): Readonly<Record<string, string>> {
  const entries: Record<string, string> = {};
  const visit = (path: string): void => {
    const metadata = lstatSync(path);
    const mode = (metadata.mode & 0o777).toString(8);
    const name = relative(root, path);
    if (metadata.isDirectory()) {
      entries[`${name}/`] = mode;
      for (const child of readdirSync(path)) visit(join(path, child));
    } else if (metadata.isSymbolicLink()) {
      entries[name] = `link to ${readlinkSync(path)}`;
    } else {
      const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
      entries[name] = `${mode} ${metadata.mtimeMs} ${digest}`;
    }
  };
  visit(root);
  return entries;
}
