import { usageEventOsForPlatform, type UsageEvent } from "@enduragent/coach-contract";
import type { Message } from "@enduragent/i18n";
import {
  createUsageEventClient,
  type UsageConsent,
  type UsageEventClientStats,
  type UsageEventRecorder,
  type UsageEventRequest,
} from "./client.js";
import {
  desktopUsageConsent,
  readDesktopUsageEventsState,
  writeDesktopUsageEventsState,
  type DesktopUsageEventsState,
} from "./desktop-state.js";
import {
  resolveUsageEventsEndpoint,
  resolveUsageEventsGate,
  type UsageEventsEnvironment,
  type UsageEventsGate,
} from "./gate.js";
import { readOrCreateUsageInstallId } from "./install-id.js";
import { botUsageLine } from "./notices.js";

export const DESKTOP_USAGE_PING_OFF_VARIABLE = "ENDURAGENT_NO_USAGE_PING";
export const DESKTOP_SHARING_SWITCH_LABEL = "Settings › Privacy";

export interface DesktopUsageEventsStatus {
  readonly gate: UsageEventsGate;
  readonly sharing: boolean;
  readonly noticeAcknowledged: boolean;
  readonly consent: UsageConsent;
  readonly persisted: boolean;
}

export interface DesktopUsageEvents extends UsageEventRecorder {
  status(): DesktopUsageEventsStatus;
  acknowledgeNotice(): DesktopUsageEventsStatus;
  markNoticeSeen(): DesktopUsageEventsStatus;
  setSharing(sharing: boolean): DesktopUsageEventsStatus;
  settled(): Promise<void>;
  stats(): UsageEventClientStats;
  close(): void;
}

export interface CreateDesktopUsageEventsInput {
  readonly homeRoot: string;
  readonly appVersion: string;
  readonly platform: string;
  readonly env: UsageEventsEnvironment;
  readonly endpoint: string | undefined;
  readonly request?: UsageEventRequest;
  readonly writeState?: (homeRoot: string, state: DesktopUsageEventsState) => void;
}

export function createDesktopUsageEvents(input: CreateDesktopUsageEventsInput): DesktopUsageEvents {
  const gate = resolveUsageEventsGate(input.env);
  const writeState = input.writeState ?? writeDesktopUsageEventsState;
  let state = readDesktopUsageEventsState(input.homeRoot).state;
  let persisted = true;
  const client = createUsageEventClient({
    surface: "desktop",
    appVersion: input.appVersion,
    os: usageEventOsForPlatform(input.platform),
    endpoint: input.endpoint,
    installId: () => readOrCreateUsageInstallId(input.homeRoot),
    consent: () => desktopUsageConsent(gate, state),
    request: input.request,
  });
  const status = (): DesktopUsageEventsStatus => ({
    gate,
    sharing: state.sharing,
    noticeAcknowledged: state.noticeAcknowledged,
    consent: desktopUsageConsent(gate, state),
    persisted,
  });
  const update = (next: DesktopUsageEventsState): DesktopUsageEventsStatus => {
    state = next;
    if (!next.sharing) client.dropBuffered();
    try {
      writeState(input.homeRoot, next);
      persisted = true;
    } catch {
      persisted = false;
    }
    client.refresh();
    return status();
  };
  return {
    record: (event: UsageEvent) => client.record(event),
    status,
    acknowledgeNotice: () => update({ ...state, noticeAcknowledged: true }),
    markNoticeSeen: () => {
      client.dropBuffered();
      return update({ ...state, noticeAcknowledged: true });
    },
    setSharing: (sharing) => update({ ...state, sharing }),
    settled: () => client.settled(),
    stats: () => client.stats(),
    close: () => client.close(),
  };
}

export function createDesktopDaemonUsage(input: {
  readonly homeRoot: string;
  readonly appVersion: string;
  readonly platform: string;
  readonly env: UsageEventsEnvironment;
  readonly request?: UsageEventRequest;
}): UsageEventRecorder & { close(): void } {
  const gate = resolveUsageEventsGate(input.env);
  const client = createUsageEventClient({
    surface: "desktop",
    appVersion: input.appVersion,
    os: usageEventOsForPlatform(input.platform),
    endpoint: resolveUsageEventsEndpoint({ official: false, env: input.env }),
    installId: () => readOrCreateUsageInstallId(input.homeRoot),
    consent: () => {
      const consent = desktopUsageConsent(gate, readDesktopUsageEventsState(input.homeRoot).state);
      return consent === "granted" ? "granted" : "denied";
    },
    request: input.request,
  });
  return { record: (event) => client.record(event), close: () => client.close() };
}

export interface DesktopHostedBotUsage {
  readonly recorder: UsageEventRecorder;
  sharing(): boolean;
  usageLine(): Message | undefined;
  settled(): Promise<void>;
  close(): void;
}

export function createDesktopHostedBotUsage(input: {
  readonly homeRoot: string;
  readonly appVersion: string;
  readonly env: UsageEventsEnvironment;
  readonly request?: UsageEventRequest;
}): DesktopHostedBotUsage {
  const gate = resolveUsageEventsGate(input.env);
  const consent = (): UsageConsent =>
    desktopUsageConsent(gate, readDesktopUsageEventsState(input.homeRoot).state);
  const endpoint = resolveUsageEventsEndpoint({ official: false, env: input.env });
  const client = createUsageEventClient({
    surface: "telegram-desktop",
    appVersion: input.appVersion,
    endpoint,
    installId: () => readOrCreateUsageInstallId(input.homeRoot),
    consent: () => (consent() === "granted" ? "granted" : "denied"),
    request: input.request,
  });
  return {
    recorder: client,
    sharing: () => endpoint !== undefined && consent() !== "denied",
    usageLine: () =>
      endpoint === undefined
        ? undefined
        : botUsageLine({
            gate,
            sharing: readDesktopUsageEventsState(input.homeRoot).state.sharing
              ? "on"
              : { offBy: DESKTOP_SHARING_SWITCH_LABEL },
            versionCheckOffBy:
              input.env[DESKTOP_USAGE_PING_OFF_VARIABLE] === "1"
                ? `${DESKTOP_USAGE_PING_OFF_VARIABLE}=1`
                : undefined,
          }),
    settled: () => client.settled(),
    close: () => client.close(),
  };
}
