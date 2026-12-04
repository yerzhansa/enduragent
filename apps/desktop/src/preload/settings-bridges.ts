import type { IpcRenderer } from "electron";
import { createStartAtLoginBridge } from "./start-at-login-bridge.js";
import { createUsageEventsBridge } from "./usage-events-bridge.js";

export function createSettingsBridges(ipcRenderer: Pick<IpcRenderer, "invoke">) {
  return {
    ...createStartAtLoginBridge(ipcRenderer),
    ...createUsageEventsBridge(ipcRenderer),
  };
}
