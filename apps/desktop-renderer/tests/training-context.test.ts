import { describe, expect, it, vi } from "vitest";
import {
  CoachClientCallTimeoutError,
  CoachClientDisconnectedError,
  CoachRpcRemoteError,
  type CoachClient,
} from "@enduragent/coach-client";
import type { AthleteState, CyclingTrainingContext } from "@enduragent/coach-contract";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import {
  createTrainingContextController,
  type TrainingContextViewState,
} from "../src/training-context/controller";

const context: CyclingTrainingContext = {
  performanceProgress: { kind: "unavailable", reason: "not-synced" },
  recentRides: { kind: "unknown", reason: "no-recent-rides" },
  trainingHistory: { kind: "unavailable", reason: "not-synced" },
  anchorZones: { kind: "unknown", reason: "missing-anchor" },
  cyclingLoad: {
    kind: "computed",
    asOf: "1998-07-18T00:00:00.000Z",
    source: "intervals.icu",
    windowDays: 7,
    value: 120,
    activityCount: 2,
    missingLoadCount: 1,
  },
  plan: { kind: "unknown", reason: "no-plan" },
  adherence: { kind: "unknown", reason: "insufficient-data" },
  wellnessTrend: { kind: "unknown", reason: "no-wellness" },
};

function athlete(trainingContext: CyclingTrainingContext | undefined = context): AthleteState {
  return {
    schemaVersion: "3",
    lastUpdated: "1998-07-18T00:00:00.000Z",
    freshness: "flag",
    degraded: true,
    lastSynced: "1998-07-17T23:00:00.000Z",
    athleteProfile: { hidden: true },
    currentStatus: { hidden: true },
    derivedMetrics: { hidden: true },
    recentActivities: [{ hidden: true }],
    plannedWorkouts: [{ hidden: true }],
    wellness: { hidden: true },
    ...(trainingContext === undefined ? {} : { trainingContext }),
  };
}

function providerWith(call: CoachClient["call"]): DesktopCoachClientProvider {
  const client = {
    handshake: {} as CoachClient["handshake"],
    call,
    close: vi.fn(async () => {}),
  } as CoachClient;
  return {
    getClient: vi.fn(async () => client),
    reconnect: vi.fn(async () => client),
    onConnectionOpen: () => () => {},
    close: vi.fn(async () => {}),
  };
}

function reopeningProviderWith(call: CoachClient["call"]): {
  readonly clients: DesktopCoachClientProvider;
  readonly open: () => void;
  readonly listening: () => number;
} {
  const client = {
    handshake: {} as CoachClient["handshake"],
    call,
    close: vi.fn(async () => {}),
  } as CoachClient;
  const listeners = new Set<() => void>();
  const open = (): void => {
    for (const listener of listeners) listener();
  };
  return {
    clients: {
      getClient: vi.fn(async () => client),
      reconnect: vi.fn(async () => {
        await Promise.resolve();
        open();
        return client;
      }),
      close: vi.fn(async () => {}),
      onConnectionOpen: vi.fn((listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }),
    },
    open,
    listening: () => listeners.size,
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("training context controller", () => {
  it("fetches canonical state and units once on start without exposing raw state fields", async () => {
    const calls: string[] = [];
    const clients = providerWith((async (method: string) => {
      calls.push(method);
      if (method === "getAthleteState") return athlete();
      if (method === "getUnitsPreference") return { value: "imperial", source: "athlete" };
      throw new TypeError();
    }) as CoachClient["call"]);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await Promise.all([controller.start(), controller.start()]);
    expect(calls.sort()).toEqual(["getAthleteState", "getUnitsPreference"]);
    expect(states.at(-1)).toEqual({
      status: "ready",
      metadata: {
        lastUpdated: "1998-07-18T00:00:00.000Z",
        lastSynced: "1998-07-17T23:00:00.000Z",
        freshness: "flag",
        degraded: true,
      },
      trainingContext: context,
      unitsPreference: { status: "ready", value: "imperial", source: "athlete" },
    });
    expect(JSON.stringify(states.at(-1))).not.toContain("hidden");
  });

  it("uses the explicit fallback for an older state and retains it on refresh failure", async () => {
    let stateCalls = 0;
    const clients = providerWith((async (method: string) => {
      if (method === "getUnitsPreference") return { value: "metric", source: "default" };
      if (method === "getAthleteState") {
        stateCalls += 1;
        if (stateCalls === 1) {
          const older = athlete();
          delete older.trainingContext;
          return older;
        }
        throw new Error("unavailable");
      }
      throw new TypeError();
    }) as CoachClient["call"]);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    const previous = states.at(-1)?.trainingContext;
    await controller.refresh();
    expect(states.at(-1)?.status).toBe("refresh-unavailable");
    expect(states.at(-1)?.trainingContext).toEqual(previous);
    expect(states.at(-1)?.trainingContext.anchorZones).toEqual({
      kind: "unknown",
      reason: "not-synced",
    });
  });

  it("coalesces refreshes during an active read into one post-flight request", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let stateCalls = 0;
    const clients = providerWith((async (method: string) => {
      if (method === "getUnitsPreference") return { value: "metric", source: "default" };
      if (method === "getAthleteState") {
        stateCalls += 1;
        if (stateCalls === 2) await gate;
        return { ...athlete(), lastUpdated: `1998-07-0${stateCalls}T00:00:00.000Z` };
      }
      throw new TypeError();
    }) as CoachClient["call"]);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    const first = controller.refresh();
    const second = controller.refresh();
    release();
    await Promise.all([first, second]);
    expect(stateCalls).toBe(3);
    expect(states.at(-1)?.metadata?.lastUpdated).toBe("1998-07-03T00:00:00.000Z");
  });

  it("reconnects the next athlete-state read after a disconnect", async () => {
    let stateCalls = 0;
    const clients = providerWith((async (method: string) => {
      if (method === "getUnitsPreference") return { value: "metric", source: "default" };
      if (method === "getAthleteState") {
        stateCalls += 1;
        if (stateCalls === 1) throw new CoachClientDisconnectedError(1006, "synthetic");
        return athlete();
      }
      throw new TypeError();
    }) as CoachClient["call"]);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    await controller.refresh();
    expect(clients.reconnect).toHaveBeenCalledTimes(1);
    expect(states.at(-1)?.status).toBe("ready");
  });

  it("asks the provider to replace the failed client and continues on the recovered one", async () => {
    const failed = {
      handshake: {} as CoachClient["handshake"],
      call: vi.fn(async (method: string) => {
        if (method === "getAthleteState") {
          throw new CoachClientDisconnectedError(1006, "synthetic");
        }
        return { value: "metric", source: "default" };
      }) as CoachClient["call"],
      close: vi.fn(async () => {}),
    } as CoachClient;
    const recovered = {
      handshake: {} as CoachClient["handshake"],
      call: vi.fn(async (method: string) => {
        if (method === "getAthleteState") return athlete();
        return { value: "metric", source: "default" };
      }) as CoachClient["call"],
      close: vi.fn(async () => {}),
    } as CoachClient;
    let current = failed;
    const clients: DesktopCoachClientProvider = {
      getClient: vi.fn(async () => current),
      reconnect: vi.fn(async () => recovered),
      onConnectionOpen: () => () => {},
      close: vi.fn(async () => {}),
    };
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    current = recovered;
    await controller.refresh();
    expect(clients.reconnect).toHaveBeenCalledWith(failed);
    expect(states.at(-1)?.status).toBe("ready");
  });

  it("renders only the authoritative units result and retains selection on failed save", async () => {
    let fail = false;
    const calls: Array<{ method: string; request: unknown }> = [];
    const clients = providerWith((async (method: string, request: unknown) => {
      calls.push({ method, request });
      if (method === "getAthleteState") return athlete();
      if (method === "getUnitsPreference") return { value: "metric", source: "default" };
      if (method === "setUnitsPreference") {
        if (fail) throw new Error("save failed");
        return { value: "imperial", source: "cycling" };
      }
      throw new TypeError();
    }) as CoachClient["call"]);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    await controller.setUnitsPreference("imperial");
    expect(states.at(-1)?.unitsPreference).toEqual({
      status: "ready",
      value: "imperial",
      source: "cycling",
    });
    fail = true;
    await controller.setUnitsPreference("metric");
    expect(states.at(-1)?.unitsPreference).toEqual({
      status: "unavailable",
      value: "imperial",
      source: "cycling",
    });
    expect(calls.filter((entry) => entry.method === "setUnitsPreference")).toEqual([
      { method: "setUnitsPreference", request: { value: "imperial" } },
      { method: "setUnitsPreference", request: { value: "metric" } },
    ]);
  });

  it("reconciles a disconnected save before applying the next explicit selection", async () => {
    let stored: "metric" | "imperial" = "metric";
    let disconnected = true;
    const calls: string[] = [];
    const clients = providerWith((async (method: string, request: unknown) => {
      calls.push(method);
      if (method === "getAthleteState") return athlete();
      if (method === "getUnitsPreference") {
        return { value: stored, source: stored === "metric" ? "default" : "cycling" };
      }
      if (method === "setUnitsPreference") {
        if (disconnected) {
          disconnected = false;
          throw new CoachClientDisconnectedError(1006, "synthetic");
        }
        stored = (request as { value: "metric" | "imperial" }).value;
        return { value: stored, source: "cycling" };
      }
      throw new TypeError();
    }) as CoachClient["call"]);
    const controller = createTrainingContextController({ clients, view: { render() {} } });
    await controller.start();
    await controller.setUnitsPreference("imperial");
    await controller.setUnitsPreference("imperial");
    expect(clients.reconnect).toHaveBeenCalledTimes(1);
    expect(calls.slice(-3)).toEqual([
      "setUnitsPreference",
      "getUnitsPreference",
      "setUnitsPreference",
    ]);
    expect(stored).toBe("imperial");
  });

  it("reconnects and reconciles when the initial units read disconnects", async () => {
    let unitReads = 0;
    let stored: "metric" | "imperial" = "metric";
    const clients = providerWith((async (method: string, request: unknown) => {
      if (method === "getAthleteState") return athlete();
      if (method === "getUnitsPreference") {
        unitReads += 1;
        if (unitReads === 1) throw new CoachClientDisconnectedError(1006, "synthetic");
        return { value: stored, source: "default" };
      }
      if (method === "setUnitsPreference") {
        stored = (request as { value: "metric" | "imperial" }).value;
        return { value: stored, source: "cycling" };
      }
      throw new TypeError();
    }) as CoachClient["call"]);
    const controller = createTrainingContextController({ clients, view: { render() {} } });
    await controller.start();
    await controller.setUnitsPreference("imperial");
    expect(clients.reconnect).toHaveBeenCalledTimes(1);
    expect(stored).toBe("imperial");
  });

  it("ignores late responses after disposal", async () => {
    let resolve!: (value: AthleteState) => void;
    const pending = new Promise<AthleteState>((accept) => {
      resolve = accept;
    });
    const clients = providerWith((async (method: string) => {
      if (method === "getAthleteState") return pending;
      return { value: "metric", source: "default" };
    }) as CoachClient["call"]);
    const render = vi.fn();
    const controller = createTrainingContextController({ clients, view: { render } });
    const started = controller.start();
    controller.dispose();
    resolve(athlete());
    await started;
    expect(render).toHaveBeenCalledTimes(3);
  });
});

describe("training context controller after the window reconnects", () => {
  function athleteStateReads(results: ReadonlyArray<"ok" | "dropped">) {
    let reads = 0;
    const call = (async (method: string) => {
      if (method === "getUnitsPreference") return { value: "metric", source: "default" };
      if (method === "getAthleteState") {
        const result = results[reads] ?? "ok";
        reads += 1;
        if (result === "dropped") throw new CoachClientDisconnectedError(1006, "synthetic");
        return athlete();
      }
      throw new TypeError();
    }) as CoachClient["call"];
    return { call, reads: () => reads };
  }

  it("reads the training data again once when a connection opens after a failed refresh", async () => {
    const coach = athleteStateReads(["ok", "dropped"]);
    const provider = reopeningProviderWith(coach.call);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients: provider.clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    await controller.refresh();
    expect(states.at(-1)?.status).toBe("refresh-unavailable");

    provider.open();

    await vi.waitFor(() => expect(states.at(-1)?.status).toBe("ready"));
    expect(coach.reads()).toBe(3);

    provider.open();
    await settle();
    expect(coach.reads()).toBe(3);
  });

  it("reads the training data once when its own reconnect opens the connection", async () => {
    const coach = athleteStateReads(["ok", "dropped"]);
    const provider = reopeningProviderWith(coach.call);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients: provider.clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    await controller.refresh();
    expect(states.at(-1)?.status).toBe("refresh-unavailable");

    await controller.refresh();
    await settle();

    expect(provider.clients.reconnect).toHaveBeenCalledTimes(1);
    expect(coach.reads()).toBe(3);
    expect(states.at(-1)?.status).toBe("ready");
  });

  it("does not add a read when a connection opens while a read waits its turn", async () => {
    let reads = 0;
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const call = (async (method: string) => {
      if (method === "getUnitsPreference") return { value: "metric", source: "default" };
      if (method === "getAthleteState") {
        reads += 1;
        if (reads === 2) throw new CoachClientDisconnectedError(1006, "synthetic");
        if (reads === 3) await held;
        return athlete();
      }
      throw new TypeError();
    }) as CoachClient["call"];
    const provider = reopeningProviderWith(call);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients: provider.clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    await controller.refresh();
    const running = controller.refresh();
    const queued = controller.refresh();
    await vi.waitFor(() => expect(reads).toBe(3));

    provider.open();
    release();
    await Promise.all([running, queued]);
    await settle();

    expect(reads).toBe(4);
    expect(states.at(-1)?.status).toBe("ready");
  });

  it("does not read the training data again when a connection opens while it is up to date", async () => {
    const coach = athleteStateReads(["ok"]);
    const provider = reopeningProviderWith(coach.call);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients: provider.clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();

    provider.open();
    await settle();

    expect(coach.reads()).toBe(1);
    expect(states.at(-1)?.status).toBe("ready");
  });

  it("stops listening for new connections once disposed", async () => {
    const coach = athleteStateReads(["ok", "dropped"]);
    const provider = reopeningProviderWith(coach.call);
    const controller = createTrainingContextController({
      clients: provider.clients,
      view: { render() {} },
    });
    await controller.start();
    await controller.refresh();
    expect(provider.listening()).toBe(1);

    controller.dispose();
    provider.open();
    await settle();

    expect(provider.listening()).toBe(0);
    expect(coach.reads()).toBe(2);
  });
});

describe("training context units after a failed call", () => {
  it.each([
    {
      failure: "a call timeout",
      error: new CoachClientCallTimeoutError("getUnitsPreference", 30_000),
      reconnects: 0,
    },
    {
      failure: "a coach error",
      error: new CoachRpcRemoteError(-32000, "coach busy"),
      reconnects: 0,
    },
    {
      failure: "a dropped connection",
      error: new CoachClientDisconnectedError(1006, "synthetic"),
      reconnects: 1,
    },
  ])(
    "shows the saved units on the next refresh after $failure at launch",
    async ({ error, reconnects }) => {
      let unitReads = 0;
      const clients = providerWith((async (method: string) => {
        if (method === "getAthleteState") return athlete();
        if (method === "getUnitsPreference") {
          unitReads += 1;
          if (unitReads === 1) throw error;
          return { value: "imperial", source: "athlete" };
        }
        throw new TypeError(method);
      }) as CoachClient["call"]);
      const states: TrainingContextViewState[] = [];
      const controller = createTrainingContextController({
        clients,
        view: { render: (state) => states.push(structuredClone(state)) },
      });
      await controller.start();
      expect(states.at(-1)?.unitsPreference).toEqual({
        status: "unavailable",
        value: "metric",
        source: "default",
      });

      await controller.refresh();
      await controller.refresh();

      await vi.waitFor(() =>
        expect({ units: states.at(-1)?.unitsPreference, unitReads }).toEqual({
          units: { status: "ready", value: "imperial", source: "athlete" },
          unitReads: 2,
        }),
      );
      await controller.refresh();
      await settle();
      expect(unitReads).toBe(2);
      expect(clients.reconnect).toHaveBeenCalledTimes(reconnects);
    },
  );

  it.each([
    {
      stored: "metric" as const,
      calls: ["getUnitsPreference", "getUnitsPreference", "setUnitsPreference"],
    },
    { stored: "imperial" as const, calls: ["getUnitsPreference", "getUnitsPreference"] },
  ])(
    "reads the stored $stored units before saving a choice made after a failed launch read",
    async ({ stored: initial, calls: expectedCalls }) => {
      let stored: "metric" | "imperial" = initial;
      let unitReads = 0;
      const calls: string[] = [];
      const clients = providerWith((async (method: string, request: unknown) => {
        if (method === "getAthleteState") return athlete();
        calls.push(method);
        if (method === "getUnitsPreference") {
          unitReads += 1;
          if (unitReads === 1) throw new CoachClientCallTimeoutError("getUnitsPreference", 30_000);
          return { value: stored, source: stored === "metric" ? "default" : "cycling" };
        }
        if (method === "setUnitsPreference") {
          stored = (request as { value: "metric" | "imperial" }).value;
          return { value: stored, source: "cycling" };
        }
        throw new TypeError(method);
      }) as CoachClient["call"]);
      const states: TrainingContextViewState[] = [];
      const controller = createTrainingContextController({
        clients,
        view: { render: (state) => states.push(structuredClone(state)) },
      });
      await controller.start();

      await controller.setUnitsPreference("imperial");

      expect({ units: states.at(-1)?.unitsPreference, calls }).toEqual({
        units: { status: "ready", value: "imperial", source: "cycling" },
        calls: expectedCalls,
      });
      expect(clients.reconnect).not.toHaveBeenCalled();
    },
  );

  it("shows the stored units on the next refresh after a save times out", async () => {
    let stored: "metric" | "imperial" = "metric";
    const clients = providerWith((async (method: string, request: unknown) => {
      if (method === "getAthleteState") return athlete();
      if (method === "getUnitsPreference") {
        return { value: stored, source: stored === "metric" ? "default" : "cycling" };
      }
      if (method === "setUnitsPreference") {
        stored = (request as { value: "metric" | "imperial" }).value;
        throw new CoachClientCallTimeoutError("setUnitsPreference", 30_000);
      }
      throw new TypeError(method);
    }) as CoachClient["call"]);
    const states: TrainingContextViewState[] = [];
    const controller = createTrainingContextController({
      clients,
      view: { render: (state) => states.push(structuredClone(state)) },
    });
    await controller.start();
    await controller.setUnitsPreference("imperial");
    expect(states.at(-1)?.unitsPreference).toEqual({
      status: "unavailable",
      value: "metric",
      source: "default",
    });

    await controller.refresh();

    await vi.waitFor(() =>
      expect(states.at(-1)?.unitsPreference).toEqual({
        status: "ready",
        value: "imperial",
        source: "cycling",
      }),
    );
  });
});
