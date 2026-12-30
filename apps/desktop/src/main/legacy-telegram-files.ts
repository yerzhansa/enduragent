import { z } from "zod";

export { LEGACY_TELEGRAM_DIRECTORY_NAME } from "./key-folder-names.js";
export const LEGACY_TELEGRAM_DIRECTORY_MODE = 0o700;
export const LEGACY_TELEGRAM_FILE_MODE = 0o600;
export const LEGACY_TELEGRAM_PROFILE_FILE_NAME = "profile.bin";
export const LEGACY_TELEGRAM_DESIRED_STATE_FILE_NAME = "desired-state.json";
export const LEGACY_TELEGRAM_POWER_STATE_FILE_NAME = "power-state.json";
export const LEGACY_ALLOWED_SENDERS_FILE_NAME = "allowed-senders.json";
export const LEGACY_ACCESS_RESET_FILE_NAME = ".telegram-access-reset";

const TOKEN_TEMPORARY_NAME = /^\.profile\.bin\.[A-Za-z0-9-]{1,128}\.(?:tmp|deleted)$/;
const STATE_TEMPORARY_NAMES = [
  /^\.desired-state\.json\.[A-Za-z0-9-]{1,128}\.(?:tmp|deleted)$/,
  /^\.power-state\.json\.[A-Za-z0-9-]{1,128}\.tmp$/,
];
const UPDATE_OFFSETS_NAME = /^telegram-offsets\.[0-9a-f]{16}\.json(?:\.tmp)?$/;
const TELEGRAM_ID = /^[1-9]\d+$/;

const allowedSenderSchema = z
  .union([z.string(), z.number()])
  .transform(String)
  .refine((id) => TELEGRAM_ID.test(id));

const desktopSendersListSchema = z
  .object({
    version: z.literal(1),
    dmPolicy: z.enum(["pairing", "allowlist"]),
    allowFrom: z.array(z.unknown()),
    primaryOperator: z.string().regex(TELEGRAM_ID).nullable().optional(),
    capturedAt: z.string().nullable().optional(),
    addedAt: z.record(z.string(), z.string()).optional(),
    desktopBotId: z.string().regex(TELEGRAM_ID),
  })
  .refine(
    ({ dmPolicy, allowFrom }) =>
      dmPolicy === "pairing" ||
      allowFrom.some((sender) => allowedSenderSchema.safeParse(sender).success),
  );

export type LegacyTelegramAppFile = "token" | "state";

export function legacyTelegramAppFile(name: string): LegacyTelegramAppFile | undefined {
  if (name === LEGACY_TELEGRAM_PROFILE_FILE_NAME || TOKEN_TEMPORARY_NAME.test(name)) {
    return "token";
  }
  if (
    name === LEGACY_TELEGRAM_DESIRED_STATE_FILE_NAME ||
    name === LEGACY_TELEGRAM_POWER_STATE_FILE_NAME ||
    STATE_TEMPORARY_NAMES.some((pattern) => pattern.test(name))
  ) {
    return "state";
  }
  return undefined;
}

export function isLegacyTelegramHomeFile(name: string): boolean {
  return UPDATE_OFFSETS_NAME.test(name) || name === `${LEGACY_ALLOWED_SENDERS_FILE_NAME}.tmp`;
}

export function isDesktopSendersList(contents: Uint8Array): boolean {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(contents);
    return desktopSendersListSchema.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}
