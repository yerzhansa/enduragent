import type { IpcRenderer } from "electron";
import {
  FREE_COACH_CANCEL_CHANNEL,
  FREE_COACH_CATALOG_CHANNEL,
  FREE_COACH_DELETE_CHANNEL,
  FREE_COACH_DELETE_STATUSES,
  FREE_COACH_OFFERED_CHANNEL,
  FREE_COACH_REFUSALS,
  FREE_COACH_REOPEN_CHANNEL,
  FREE_COACH_SIGN_IN_CHANNEL,
  FREE_COACH_SIGN_IN_STATUSES,
  FREE_COACH_SIGN_OUT_CHANNEL,
} from "../main/free-coach/channels.js";
import { exactKeys, record } from "./shape.js";

function parseBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new TypeError();
  return value;
}

function parseAnswer(statuses: ReadonlySet<string>) {
  return (value: unknown): unknown => {
    if (!record(value) || typeof value.status !== "string") throw new TypeError();
    if (statuses.has(value.status) && exactKeys(value, ["status"])) {
      return { status: value.status };
    }
    if (
      value.status === "refused" &&
      exactKeys(value, ["status", "reason"]) &&
      typeof value.reason === "string" &&
      FREE_COACH_REFUSALS.has(value.reason)
    ) {
      return { status: "refused", reason: value.reason };
    }
    throw new TypeError();
  };
}

const SIGN_OUT_STATUSES: ReadonlySet<string> = new Set(["signed-out"]);

export function createFreeCoachBridge(ipc: Pick<IpcRenderer, "invoke">) {
  const call =
    <T>(channel: string, parse: (value: unknown) => T) =>
    async (...args: unknown[]): Promise<T> => {
      if (args.length !== 0) throw new TypeError();
      try {
        return parse(await ipc.invoke(channel));
      } catch {
        throw new TypeError();
      }
    };
  return {
    freeCoachOffered: call(FREE_COACH_OFFERED_CHANNEL, parseBoolean),
    freeCoachSignIn: call(FREE_COACH_SIGN_IN_CHANNEL, parseAnswer(FREE_COACH_SIGN_IN_STATUSES)),
    freeCoachCancel: call(FREE_COACH_CANCEL_CHANNEL, parseBoolean),
    freeCoachReopen: call(FREE_COACH_REOPEN_CHANNEL, parseBoolean),
    freeCoachSignOut: call(FREE_COACH_SIGN_OUT_CHANNEL, parseAnswer(SIGN_OUT_STATUSES)),
    freeCoachDelete: call(FREE_COACH_DELETE_CHANNEL, parseAnswer(FREE_COACH_DELETE_STATUSES)),
    freeCoachReadCatalog: call(FREE_COACH_CATALOG_CHANNEL, parseBoolean),
  };
}
