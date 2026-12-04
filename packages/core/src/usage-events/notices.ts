import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { msg, type Message } from "@enduragent/i18n";
import {
  USAGE_EVENTS_DO_NOT_TRACK_ON,
  USAGE_EVENTS_TELEMETRY_OFF,
  type UsageEventsGate,
} from "./gate.js";

export const USAGE_NOTICE_MARKER_FILE = "usage-notice-shown";
export const USAGE_EVENTS_PRIVACY_URL = "https://enduragent.icu/privacy.html";
export const USAGE_EVENTS_PRODUCT = "Enduragent";

const OFF_VARIABLES = {
  telemetryVariable: USAGE_EVENTS_TELEMETRY_OFF,
  doNotTrackVariable: USAGE_EVENTS_DO_NOT_TRACK_ON,
} as const;

export type CliUsageNoticeOutcome = "shown" | "shown-unmarked" | "already-shown" | "off";

export function cliUsageNotice(displayName: string): Message {
  return msg("cli.startup.usageNotice", { displayName, ...OFF_VARIABLES });
}

export function cliUsagePrivacyLine(): Message {
  return msg("cli.startup.usagePrivacy", { ...OFF_VARIABLES, url: USAGE_EVENTS_PRIVACY_URL });
}

export function showCliUsageNoticeOnce(input: {
  readonly gate: UsageEventsGate;
  readonly dataDir: string;
  readonly displayName: string;
  readonly write: (notice: Message) => void;
}): CliUsageNoticeOutcome {
  if (input.gate.kind === "off") return "off";
  const marker = join(input.dataDir, USAGE_NOTICE_MARKER_FILE);
  if (existsSync(marker)) return "already-shown";
  input.write(cliUsageNotice(input.displayName));
  try {
    mkdirSync(input.dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(marker, `${new Date().toISOString()}\n`, { mode: 0o600 });
    return "shown";
  } catch {
    return "shown-unmarked";
  }
}

export interface BotUsageLineInput {
  readonly gate: UsageEventsGate;
  readonly sharing?: "on" | { readonly offBy: string };
  readonly versionCheckOffBy?: string;
}

export function botUsageLine(input: BotUsageLineInput): Message {
  if (input.gate.kind === "off" && input.gate.reason === "ci") return msg("telegram.usage.ci");
  const offBy =
    input.gate.kind === "off"
      ? input.gate.variable
      : input.sharing !== undefined && input.sharing !== "on"
        ? input.sharing.offBy
        : undefined;
  if (offBy === undefined) return msg("telegram.usage.on", { ...OFF_VARIABLES });
  return input.versionCheckOffBy === undefined
    ? msg("telegram.usage.off", { variable: offBy })
    : msg("telegram.usage.offNoCheck", { variable: offBy, checkVariable: input.versionCheckOffBy });
}

export function telegramWelcomeUsage(): Message {
  return msg("telegram.welcomeUsage", { product: USAGE_EVENTS_PRODUCT });
}
