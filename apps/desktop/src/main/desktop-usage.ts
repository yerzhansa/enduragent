import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import type { UsageEventPage, UsageEventProperties } from "@enduragent/coach-contract";
import {
  continuousIntegrationVariable,
  createAppUpdateTracker,
  createDesktopUsageEvents,
  createUsageDayMark,
  DESKTOP_USAGE_PING_OFF_VARIABLE,
  resolveUsageEventsEndpoint,
  USAGE_EVENTS_ENDPOINT_VARIABLE,
  type AppUpdateTracker,
  type DesktopUsageEventsStatus,
  type PendingAppUpdateHow,
  type UsageEventsEnvironment,
} from "@enduragent/core";
import type { DesktopRelease } from "./desktop-heartbeat.js";
import { isTrustedConnectionRequest } from "./security.js";
import type { DesktopUpdateUsageEvent } from "./update-usage.js";
import {
  DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL,
  DESKTOP_USAGE_EVENTS_READ_CHANNEL,
  DESKTOP_USAGE_EVENTS_RECORD_CHANNEL,
  parseRendererUsageEvent,
  parseUsageEventsChange,
  type UsageEventsChange,
  type UsageEventsLock,
  type UsageEventsView,
} from "./usage-events-contract.js";

type TrustCheck = (
  event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">,
  window: BrowserWindow | undefined,
) => boolean;

export type DesktopMainUsageEvent =
  | {
      readonly name: "provider_connected";
      readonly properties: { readonly provider: "enduragent-free" };
    }
  | { readonly name: "free_grants_paused_shown" }
  | { readonly name: "enduragent_account_erased" }
  | DesktopUpdateUsageEvent
  | {
      readonly name: "tray_item_used";
      readonly properties: UsageEventProperties<"tray_item_used">;
    }
  | {
      readonly name: "startup_error_shown";
      readonly properties: UsageEventProperties<"startup_error_shown">;
    };

export type DesktopLaunch = NonNullable<UsageEventProperties<"app_opened">["launch"]>;

export const DESKTOP_USAGE_SETTLE_MS = 1_500;

export function startupErrorCause(
  cause: string,
): UsageEventProperties<"startup_error_shown">["cause"] {
  switch (cause) {
    case "not-configured":
    case "unreadable":
    case "malformed":
    case "contention":
    case "version-mismatch":
    case "unexpected":
      return cause;
    case "restart-exhausted":
      return "service-stopped";
    default:
      return "unavailable";
  }
}

export interface DesktopUsage {
  view(): UsageEventsView;
  record(event: DesktopMainUsageEvent): void;
  recordFeedbackSent(feedbackId: string): void;
  expectUpdate(toVersion: string | undefined, how: PendingAppUpdateHow): void;
  forgetUpdate(): void;
  settled(timeoutMs?: number): Promise<void>;
  change(change: UsageEventsChange): UsageEventsView;
  installIpc(
    ipcMain: Pick<IpcMain, "handle" | "removeHandler">,
    currentWindow: () => BrowserWindow | null,
  ): void;
  close(): void;
}

export function publishUsageEventsEndpoint(
  target: NodeJS.ProcessEnv,
  endpoint: string | undefined,
): void {
  if (endpoint === undefined) delete target[USAGE_EVENTS_ENDPOINT_VARIABLE];
  else target[USAGE_EVENTS_ENDPOINT_VARIABLE] = endpoint;
}

export function usageEventsLock(
  status: DesktopUsageEventsStatus,
  env: UsageEventsEnvironment,
): UsageEventsLock | null {
  if (status.gate.kind === "on") return null;
  if (status.gate.reason === "variable")
    return { kind: "variable", variable: status.gate.variable };
  return { kind: "ci", variable: continuousIntegrationVariable(env) ?? "CI" };
}

export function usageCheckInOffBy(env: UsageEventsEnvironment): string | null {
  return env[DESKTOP_USAGE_PING_OFF_VARIABLE] === "1"
    ? `${DESKTOP_USAGE_PING_OFF_VARIABLE}=1`
    : null;
}

export function usageEventsView(
  status: DesktopUsageEventsStatus,
  endpoint: string | undefined,
  env: UsageEventsEnvironment,
): UsageEventsView {
  const canSend = endpoint !== undefined;
  return {
    canSend,
    sharing: status.sharing,
    lock: usageEventsLock(status, env),
    checkInOffBy: usageCheckInOffBy(env),
  };
}

export function createDesktopUsage(
  release: DesktopRelease,
  input: {
    readonly homeRoot: string;
    readonly processEnvironment: NodeJS.ProcessEnv;
    readonly createEvents?: typeof createDesktopUsageEvents;
    readonly isTrusted?: TrustCheck;
    readonly launch?: () => DesktopLaunch;
    readonly storeInstall?: boolean;
    readonly updates?: AppUpdateTracker;
    readonly now?: () => number;
  },
): DesktopUsage {
  const endpoint = resolveUsageEventsEndpoint({
    official: release.official,
    env: release.environment,
  });
  publishUsageEventsEndpoint(input.processEnvironment, endpoint);
  const events = (input.createEvents ?? createDesktopUsageEvents)({
    homeRoot: input.homeRoot,
    appVersion: release.appVersion,
    platform: release.platform,
    env: release.environment,
    endpoint,
    request: release.request,
  });
  const isTrusted = input.isTrusted ?? isTrustedConnectionRequest;
  const updates =
    input.updates ??
    createAppUpdateTracker({
      directory: input.homeRoot,
      surface: "desktop",
      appVersion: release.appVersion,
      unmarkedHow: input.storeInstall === true ? "store" : "other",
    });
  const now = input.now ?? Date.now;
  const stateDay = createUsageDayMark({ directory: input.homeRoot, surface: "desktop" });
  const sending = (): boolean => {
    const status = events.status();
    return endpoint !== undefined && status.sharing && status.gate.kind === "on";
  };
  let disposeIpc: (() => void) | undefined;
  let page: UsageEventPage | undefined;
  let opened = false;
  let closed = false;
  let pausedShown = false;
  const view = (): UsageEventsView =>
    usageEventsView(events.status(), endpoint, release.environment);
  const change = (next: UsageEventsChange): UsageEventsView => {
    if (!closed && events.status().gate.kind === "on") events.setSharing(next.sharing);
    return view();
  };
  const recordOpened = (): void => {
    if (opened || closed) return;
    opened = true;
    const launch = input.launch?.();
    events.record({
      name: "app_opened",
      ...(launch === undefined ? {} : { properties: { launch } }),
    });
    if (endpoint === undefined) return;
    for (const event of updates.eventsAtStart()) events.record(event);
  };
  const record = (event: DesktopMainUsageEvent): void => {
    if (closed) return;
    if (event.name === "free_grants_paused_shown") {
      if (pausedShown) return;
      pausedShown = true;
    }
    events.record(event);
  };
  return {
    view,
    change,
    record,
    recordFeedbackSent(feedbackId) {
      if (closed || page === undefined) return;
      events.record({ name: "feedback_sent", properties: { page, feedback_id: feedbackId } });
    },
    expectUpdate(toVersion, how) {
      if (!closed && endpoint !== undefined) updates.expect(toVersion, how);
    },
    forgetUpdate() {
      if (!closed && endpoint !== undefined) updates.forget();
    },
    async settled(timeoutMs = DESKTOP_USAGE_SETTLE_MS) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });
      await Promise.race([Promise.allSettled([events.settled()]), timeout]);
      clearTimeout(timer);
    },
    installIpc(ipcMain, currentWindow) {
      disposeIpc?.();
      const trusted = (event: IpcMainInvokeEvent, args: unknown[], arity: number): void => {
        if (!isTrusted(event, currentWindow() ?? undefined)) {
          throw new Error("untrusted desktop usage events request");
        }
        if (args.length !== arity) throw new TypeError("invalid desktop usage events request");
      };
      ipcMain.handle(DESKTOP_USAGE_EVENTS_READ_CHANNEL, (event, ...args: unknown[]) => {
        trusted(event, args, 0);
        recordOpened();
        return view();
      });
      ipcMain.handle(DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL, (event, ...args: unknown[]) => {
        trusted(event, args, 1);
        const parsed = parseUsageEventsChange(args[0]);
        if (parsed === undefined) throw new TypeError("invalid desktop usage events request");
        return change(parsed);
      });
      ipcMain.handle(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, (event, ...args: unknown[]) => {
        trusted(event, args, 1);
        const parsed = parseRendererUsageEvent(args[0]);
        if (parsed === undefined) throw new TypeError("invalid desktop usage events request");
        if (parsed.name === "page_opened") page = parsed.properties.page;
        if (closed) return;
        if (parsed.name === "app_state") {
          const at = now();
          if (!sending() || !stateDay.due(at)) return;
          stateDay.mark(at);
        }
        events.record(parsed);
      });
      disposeIpc = () => {
        disposeIpc = undefined;
        ipcMain.removeHandler(DESKTOP_USAGE_EVENTS_READ_CHANNEL);
        ipcMain.removeHandler(DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL);
        ipcMain.removeHandler(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL);
      };
    },
    close() {
      if (closed) return;
      closed = true;
      disposeIpc?.();
      events.close();
    },
  };
}
