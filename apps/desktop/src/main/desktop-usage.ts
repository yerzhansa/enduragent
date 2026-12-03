import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import {
  continuousIntegrationVariable,
  createDesktopUsageEvents,
  DESKTOP_USAGE_PING_OFF_VARIABLE,
  resolveUsageEventsEndpoint,
  USAGE_EVENTS_ENDPOINT_VARIABLE,
  type DesktopUsageEvents,
  type DesktopUsageEventsStatus,
  type UsageEventsEnvironment,
} from "@enduragent/core";
import type { DesktopRelease } from "./desktop-heartbeat.js";
import { isTrustedConnectionRequest } from "./security.js";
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

interface NoticeSender {
  once(event: "destroyed", listener: () => void): unknown;
}

export interface DesktopUsage {
  view(): UsageEventsView;
  change(change: UsageEventsChange, sender?: NoticeSender): UsageEventsView;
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
    noticePending: canSend && status.consent === "pending",
    noticeAcknowledged: status.noticeAcknowledged,
    lock: usageEventsLock(status, env),
    checkInOffBy: usageCheckInOffBy(env),
  };
}

function applyChange(events: DesktopUsageEvents, change: UsageEventsChange): void {
  const acknowledge = (): void => {
    if (events.status().gate.kind === "on") events.acknowledgeNotice();
  };
  if (change.kind === "sharing") {
    events.setSharing(change.sharing);
    if (change.acknowledge) acknowledge();
  } else if (change.kind === "acknowledge") {
    acknowledge();
  }
}

export function createDesktopUsage(
  release: DesktopRelease,
  input: {
    readonly homeRoot: string;
    readonly processEnvironment: NodeJS.ProcessEnv;
    readonly createEvents?: typeof createDesktopUsageEvents;
    readonly isTrusted?: TrustCheck;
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
  const watchedSenders = new WeakSet<NoticeSender>();
  const isTrusted = input.isTrusted ?? isTrustedConnectionRequest;
  let disposeIpc: (() => void) | undefined;
  let noticeShown = false;
  let opened = false;
  let closed = false;
  const view = (): UsageEventsView =>
    usageEventsView(events.status(), endpoint, release.environment);
  const seenIfUnanswered = (): void => {
    if (noticeShown && events.status().consent === "pending") events.markNoticeSeen();
  };
  const change = (next: UsageEventsChange, sender?: NoticeSender): UsageEventsView => {
    if (closed) return view();
    if (next.kind === "notice-shown" && view().noticePending) {
      noticeShown = true;
      if (sender !== undefined && !watchedSenders.has(sender)) {
        watchedSenders.add(sender);
        sender.once("destroyed", seenIfUnanswered);
      }
    }
    applyChange(events, next);
    return view();
  };
  const recordOpened = (): void => {
    if (opened || closed) return;
    opened = true;
    events.record({ name: "app_opened" });
  };
  return {
    view,
    change,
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
        return change(parsed, event.sender);
      });
      ipcMain.handle(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, (event, ...args: unknown[]) => {
        trusted(event, args, 1);
        const parsed = parseRendererUsageEvent(args[0]);
        if (parsed === undefined) throw new TypeError("invalid desktop usage events request");
        if (!closed) events.record(parsed);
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
      seenIfUnanswered();
      closed = true;
      disposeIpc?.();
      events.close();
    },
  };
}
