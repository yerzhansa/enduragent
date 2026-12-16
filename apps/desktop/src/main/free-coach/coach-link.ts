import { randomUUID } from "node:crypto";
import { CoachRpcRemoteError, connectCoachClient } from "@enduragent/coach-client";
import type { FreeCoachMainEvent } from "@enduragent/coach-contract";
import type { createConnectionRuntimeAuthority } from "../credential-runtime.js";
import { REAL_RUNTIME_RETRY_CLOCK, type RuntimeRetryClock } from "./runtime-retry.js";

type CoachConnection = Parameters<typeof createConnectionRuntimeAuthority>[0];

export type FreeCoachLinkResult = "accepted" | "refused" | "not-delivered";

export interface FreeCoachCoachLink {
  send(event: FreeCoachMainEvent): Promise<FreeCoachLinkResult>;
}

export interface FreeCoachCoachLinkOptions {
  readonly connection: () => CoachConnection | undefined;
  readonly connect?: typeof connectCoachClient;
  readonly createId?: () => string;
  readonly clock?: RuntimeRetryClock;
}

const FINAL_EVENTS: ReadonlySet<FreeCoachMainEvent["kind"]> = new Set([
  "sign-in-ended",
  "delete-ended",
  "signed-out",
  "key-lost",
]);
const FIRST_DELAY_MS = 250;
const LONGEST_DELAY_MS = 4_000;

export function createFreeCoachCoachLink(options: FreeCoachCoachLinkOptions): FreeCoachCoachLink {
  const connect = options.connect ?? connectCoachClient;
  const createId = options.createId ?? randomUUID;
  const clock = options.clock ?? REAL_RUNTIME_RETRY_CLOCK;
  let previous: Promise<unknown> = Promise.resolve();

  const deliver = async (
    event: FreeCoachMainEvent,
    actionId: string,
  ): Promise<FreeCoachLinkResult> => {
    const connection = options.connection();
    if (connection === undefined) return "not-delivered";
    let client: Awaited<ReturnType<typeof connectCoachClient>>;
    try {
      client = await connect({
        url: connection.url,
        token: connection.token,
        expectedAthleteHome: connection.athleteHome,
      });
    } catch {
      return "not-delivered";
    }
    try {
      const result = await client.call("chat.act", {
        chatId: "desktop",
        actionId,
        action: { kind: "free-coach", event },
      });
      return result.status === "accepted" ? "accepted" : "refused";
    } catch (error) {
      return error instanceof CoachRpcRemoteError ? "refused" : "not-delivered";
    } finally {
      await client.close().then(
        () => true,
        () => false,
      );
    }
  };

  const deliverUntilAnswered = async (event: FreeCoachMainEvent): Promise<FreeCoachLinkResult> => {
    const actionId = createId();
    let wait = FIRST_DELAY_MS;
    for (;;) {
      const result = await deliver(event, actionId);
      if (result !== "not-delivered" || !FINAL_EVENTS.has(event.kind)) return result;
      await clock.sleep(wait);
      wait = Math.min(wait * 2, LONGEST_DELAY_MS);
    }
  };

  return {
    send(event) {
      const delivered = previous.then(() => deliverUntilAnswered(event));
      previous = delivered;
      return delivered;
    },
  };
}
