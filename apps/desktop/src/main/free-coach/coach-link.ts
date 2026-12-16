import { randomUUID } from "node:crypto";
import { connectCoachClient } from "@enduragent/coach-client";
import type { FreeCoachMainEvent } from "@enduragent/coach-contract";
import type { createConnectionRuntimeAuthority } from "../credential-runtime.js";

type CoachConnection = Parameters<typeof createConnectionRuntimeAuthority>[0];

export interface FreeCoachCoachLink {
  send(event: FreeCoachMainEvent): Promise<boolean>;
}

export interface FreeCoachCoachLinkOptions {
  readonly connection: () => CoachConnection | undefined;
  readonly connect?: typeof connectCoachClient;
  readonly createId?: () => string;
}

export function createFreeCoachCoachLink(options: FreeCoachCoachLinkOptions): FreeCoachCoachLink {
  const connect = options.connect ?? connectCoachClient;
  const createId = options.createId ?? randomUUID;
  let previous: Promise<boolean> = Promise.resolve(true);

  const deliver = async (event: FreeCoachMainEvent): Promise<boolean> => {
    const connection = options.connection();
    if (connection === undefined) return false;
    try {
      const client = await connect({
        url: connection.url,
        token: connection.token,
        expectedAthleteHome: connection.athleteHome,
      });
      try {
        const result = await client.call("chat.act", {
          chatId: "desktop",
          actionId: createId(),
          action: { kind: "free-coach", event },
        });
        return result.status === "accepted";
      } finally {
        await client.close();
      }
    } catch {
      return false;
    }
  };

  return {
    send(event) {
      const delivered = previous.then(() => deliver(event));
      previous = delivered;
      return delivered;
    },
  };
}
