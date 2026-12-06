import type { WorkoutChangeSets } from "./service.js";

type Connection =
  | { readonly kind: "unavailable" }
  | { readonly kind: "connecting"; readonly attempt: Promise<WorkoutChangeSets> }
  | { readonly kind: "connected"; readonly service: WorkoutChangeSets }
  | { readonly kind: "closed" };

export async function openWorkoutChangeSetsWhenReachable(
  open: () => Promise<WorkoutChangeSets>,
  onUnavailable: (error: unknown) => void,
): Promise<WorkoutChangeSets> {
  try {
    return await open();
  } catch (error) {
    onUnavailable(error);
    return reconnectingWorkoutChangeSets(open);
  }
}

function reconnectingWorkoutChangeSets(open: () => Promise<WorkoutChangeSets>): WorkoutChangeSets {
  let connection: Connection = { kind: "unavailable" };
  const discarded = new Set<string>();

  async function adopt(service: WorkoutChangeSets): Promise<WorkoutChangeSets> {
    if (connection.kind === "closed") {
      await service.close();
      throw new Error("Workout approval service is closed.");
    }
    connection = { kind: "connected", service };
    for (const chatId of discarded) {
      await service.discard({ chatId });
      discarded.delete(chatId);
    }
    return service;
  }

  function connect(): Promise<WorkoutChangeSets> {
    if (connection.kind === "connected") return Promise.resolve(connection.service);
    if (connection.kind === "closed")
      return Promise.reject(new Error("Workout approval service is closed."));
    if (connection.kind === "unavailable") {
      const attempt = open().then(adopt, (error: unknown) => {
        if (connection.kind === "connecting") connection = { kind: "unavailable" };
        throw error;
      });
      connection = { kind: "connecting", attempt };
    }
    return connection.attempt;
  }

  function connected(): WorkoutChangeSets | undefined {
    return connection.kind === "connected" ? connection.service : undefined;
  }

  return {
    preparation: {
      readPending: async (request) => (await connect()).preparation.readPending(request),
      prepare: async (request) => {
        const service = connected();
        if (service === undefined && request.preparation.kind === "incomplete")
          return { kind: "incomplete", message: request.preparation.reason };
        return (service ?? (await connect())).preparation.prepare(request);
      },
      settleTurn: async (request) => connected()?.preparation.settleTurn(request),
    },
    review: async (request) => (await connected()?.review(request)) ?? null,
    acknowledgeDelivery: async (request) =>
      (await connected()?.acknowledgeDelivery(request)) ?? null,
    resolve: async (request) => (await connect()).resolve(request),
    async discard(request) {
      const service = connected();
      if (service === undefined) discarded.add(request.chatId);
      else await service.discard(request);
    },
    async recover() {
      await connect();
    },
    async close() {
      const service = connected();
      connection = { kind: "closed" };
      await service?.close();
    },
  };
}
