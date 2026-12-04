import { usageEventOsForPlatform } from "@enduragent/coach-contract";
import type { Message } from "@enduragent/i18n";
import { binaryEnvVar, type BinaryConfig } from "../binary.js";
import type { TelegramUsageCapabilities } from "../channels/telegram-host.js";
import { createUsageEventClient, type UsageEventClient, type UsageEventRequest } from "./client.js";
import {
  resolveUsageEventsEndpoint,
  resolveUsageEventsGate,
  type UsageEventsEnvironment,
  type UsageEventsGate,
} from "./gate.js";
import { readOrCreateUsageInstallId } from "./install-id.js";
import { botUsageLine, showCliUsageNoticeOnce, type CliUsageNoticeOutcome } from "./notices.js";

export const USAGE_EVENTS_BUILD_VARIABLE = "ENDURAGENT_USAGE_EVENTS_BUILD";
export const USAGE_EVENTS_OFFICIAL_BUILD = "official";

export interface BinaryUsageEvents {
  readonly gate: UsageEventsGate;
  readonly client: UsageEventClient;
  readonly telegram: TelegramUsageCapabilities;
  announceCli(write: (notice: Message) => void): CliUsageNoticeOutcome;
  announceBot(write: (line: Message) => void): void;
}

export function dailyVersionCheckOffBy(
  binaryName: string,
  env: UsageEventsEnvironment,
): string | undefined {
  const variable = binaryEnvVar(binaryName, "NO_UPDATE_CHECK");
  const value = env[variable];
  return value ? `${variable}=${value}` : undefined;
}

export function isOfficialBinaryBuild(): boolean {
  return process.env.ENDURAGENT_USAGE_EVENTS_BUILD === USAGE_EVENTS_OFFICIAL_BUILD;
}

export function createBinaryUsageEvents(input: {
  readonly binary: BinaryConfig;
  readonly dataDir: string;
  readonly mode: "cli" | "telegram";
  readonly appVersion: string;
  readonly env: UsageEventsEnvironment;
  readonly platform: string;
  readonly official: boolean;
  readonly request?: UsageEventRequest;
}): BinaryUsageEvents {
  const gate = resolveUsageEventsGate(input.env);
  const cli = input.mode === "cli";
  const endpoint = resolveUsageEventsEndpoint({ official: input.official, env: input.env });
  const client = createUsageEventClient({
    surface: cli ? "cli" : "telegram-self-hosted",
    appVersion: input.appVersion,
    ...(cli ? { os: usageEventOsForPlatform(input.platform) } : {}),
    endpoint,
    installId: () => readOrCreateUsageInstallId(input.dataDir),
    consent: () => (gate.kind === "on" ? "granted" : "denied"),
    request: input.request,
  });
  return {
    gate,
    client,
    telegram: { recorder: client, sharing: () => gate.kind === "on" && endpoint !== undefined },
    announceCli(write) {
      const outcome = showCliUsageNoticeOnce({
        gate,
        dataDir: input.dataDir,
        displayName: input.binary.displayName,
        write,
      });
      if (outcome !== "off") client.record({ name: "app_opened" });
      return outcome;
    },
    announceBot(write) {
      write(
        botUsageLine({
          gate,
          versionCheckOffBy: dailyVersionCheckOffBy(input.binary.binaryName, input.env),
        }),
      );
      client.record({ name: "app_opened" });
    },
  };
}

export async function recordSelfHostedPairing(input: {
  readonly binary: BinaryConfig;
  readonly dataDir: string;
  readonly appVersion: string;
  readonly env: UsageEventsEnvironment;
  readonly official: boolean;
  readonly write: (notice: Message) => void;
  readonly request?: UsageEventRequest;
}): Promise<void> {
  const events = createBinaryUsageEvents({
    ...input,
    mode: "telegram",
    platform: process.platform,
  });
  if (!events.telegram.sharing()) return;
  showCliUsageNoticeOnce({
    gate: events.gate,
    dataDir: input.dataDir,
    displayName: input.binary.displayName,
    write: input.write,
  });
  events.telegram.recorder.record({ name: "telegram_paired" });
  await events.client.settled();
  events.client.close();
}
