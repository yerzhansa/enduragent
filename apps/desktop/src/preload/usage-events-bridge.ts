import type { IpcRenderer } from "electron";
import {
  DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL,
  DESKTOP_USAGE_EVENTS_READ_CHANNEL,
  DESKTOP_USAGE_EVENTS_RECORD_CHANNEL,
  parseRendererUsageEvent,
  parseUsageEventsChange,
  parseUsageEventsView,
  type UsageEventsView,
} from "../main/usage-events-contract.js";

function view(value: unknown): UsageEventsView {
  const parsed = parseUsageEventsView(value);
  if (parsed === undefined) throw new TypeError();
  return parsed;
}

export function createUsageEventsBridge(ipcRenderer: Pick<IpcRenderer, "invoke">) {
  return {
    readUsageEvents: async (...args: unknown[]) => {
      if (args.length !== 0) throw new TypeError();
      return view(await ipcRenderer.invoke(DESKTOP_USAGE_EVENTS_READ_CHANNEL));
    },
    changeUsageEvents: async (change: unknown, ...args: unknown[]) => {
      const parsed = parseUsageEventsChange(change);
      if (args.length !== 0 || parsed === undefined) throw new TypeError();
      return view(await ipcRenderer.invoke(DESKTOP_USAGE_EVENTS_CHANGE_CHANNEL, parsed));
    },
    recordUsageEvent: async (event: unknown, ...args: unknown[]) => {
      const parsed = parseRendererUsageEvent(event);
      if (args.length !== 0 || parsed === undefined) throw new TypeError();
      await ipcRenderer.invoke(DESKTOP_USAGE_EVENTS_RECORD_CHANNEL, parsed);
    },
  };
}
