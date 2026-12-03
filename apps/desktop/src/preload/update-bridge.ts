import type { IpcRenderer } from "electron";
import {
  DESKTOP_UPDATE_CHECK_CHANNEL,
  DESKTOP_UPDATE_GET_CHANNEL,
  DESKTOP_UPDATE_RESTART_CHANNEL,
} from "../main/constants.js";

export function createUpdateBridge<State>(
  ipcRenderer: Pick<IpcRenderer, "invoke">,
  parseState: (value: unknown) => State,
  listeners: Set<(state: State) => void>,
) {
  return {
    getUpdateState: async () => parseState(await ipcRenderer.invoke(DESKTOP_UPDATE_GET_CHANNEL)),
    checkForUpdates: async () => parseState(await ipcRenderer.invoke(DESKTOP_UPDATE_CHECK_CHANNEL)),
    restartToUpdate: async () =>
      parseState(await ipcRenderer.invoke(DESKTOP_UPDATE_RESTART_CHANNEL)),
    onUpdateState: (listener: unknown) => {
      if (typeof listener !== "function") throw new TypeError();
      const typedListener = listener as (state: State) => void;
      listeners.add(typedListener);
      let active = true;
      return (): void => {
        if (!active) return;
        active = false;
        listeners.delete(typedListener);
      };
    },
  };
}
