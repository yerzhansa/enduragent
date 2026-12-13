import { AsyncLocalStorage } from "node:async_hooks";
import type { ResolvedModelProfile, UsageEvent } from "@enduragent/coach-contract";
import type { UsagePort } from "@enduragent/engine";
import { usageLedgerPort } from "../usage-ledger-port.js";
import type { UsageEventRecorder } from "./client.js";
import { coachReplyFinishedEvent } from "./coach-reply.js";

const turnRecorder = new AsyncLocalStorage<UsageEventRecorder>();

export function withUsageTurnRecorder<T extends object>(
  target: T,
  recorder: UsageEventRecorder,
): T {
  return new Proxy(target, {
    get(object, property, receiver) {
      const value: unknown = Reflect.get(object, property, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) =>
        turnRecorder.run(recorder, () => Reflect.apply(value, object, args));
    },
  });
}

/** Records for the surface whose call runs now, as `withUsageTurnRecorder` set it. */
export function recordUsageEvent(event: UsageEvent): void {
  turnRecorder.getStore()?.record(event);
}

export function usagePortWithTurnRecorder(port: UsagePort, chat: ResolvedModelProfile): UsagePort {
  return {
    ...port,
    append(line) {
      port.append(line);
      const recorder = turnRecorder.getStore();
      if (recorder === undefined) return;
      const event = coachReplyFinishedEvent(line, chat);
      if (event !== undefined) recorder.record(event);
    },
    messagesSent(count) {
      port.messagesSent?.(count);
      const recorder = turnRecorder.getStore();
      if (recorder === undefined) return;
      for (let sent = 0; sent < count; sent += 1) recorder.record({ name: "message_sent" });
    },
  };
}

export function turnRecordingUsageLedgerPort(
  dataDir: string,
  chat: ResolvedModelProfile,
): UsagePort {
  return usagePortWithTurnRecorder(usageLedgerPort(dataDir), chat);
}
