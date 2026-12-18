import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  FREE_COACH_CANCEL_CHANNEL,
  FREE_COACH_CATALOG_CHANNEL,
  FREE_COACH_DELETE_CHANNEL,
  FREE_COACH_OFFERED_CHANNEL,
  FREE_COACH_REOPEN_CHANNEL,
  FREE_COACH_SIGN_IN_CHANNEL,
  FREE_COACH_SIGN_OUT_CHANNEL,
} from "./channels.js";
import type { FreeCoachFlows } from "./flows.js";

type Answer = { readonly status: string; readonly reason?: string };

function minimized(answer: Answer): Answer {
  return answer.reason === undefined
    ? { status: answer.status }
    : { status: answer.status, reason: answer.reason };
}

export function installFreeCoachIpc(input: {
  readonly ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  readonly isTrusted: (event: IpcMainInvokeEvent) => boolean;
  readonly flows: FreeCoachFlows;
}): () => void {
  const { flows } = input;
  const handlers: ReadonlyArray<readonly [string, () => unknown]> = [
    [FREE_COACH_OFFERED_CHANNEL, () => flows.offered()],
    [FREE_COACH_SIGN_IN_CHANNEL, async () => minimized(await flows.signIn())],
    [FREE_COACH_CANCEL_CHANNEL, () => flows.cancel()],
    [FREE_COACH_REOPEN_CHANNEL, () => flows.reopen()],
    [FREE_COACH_SIGN_OUT_CHANNEL, async () => minimized(await flows.signOut())],
    [FREE_COACH_DELETE_CHANNEL, async () => minimized(await flows.deleteAccount())],
    [FREE_COACH_CATALOG_CHANNEL, () => flows.readCatalog()],
  ];
  for (const [channel, run] of handlers) {
    input.ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!input.isTrusted(event)) throw new Error("untrusted Free Coach request");
      if (args.length !== 0) throw new TypeError("invalid Free Coach request");
      return run();
    });
  }
  return () => {
    for (const [channel] of handlers) input.ipcMain.removeHandler(channel);
  };
}
