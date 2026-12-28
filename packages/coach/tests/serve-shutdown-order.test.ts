import { describe, expect, it, vi } from "vitest";
import { EXIT_SUCCESS } from "@enduragent/coach-contract";
import {
  DaemonAdmissionClosedError,
  createInvocationCoordinator,
  type AdmissionFence,
  type InvocationCoordinator,
} from "../src/daemon/invocation-coordinator.js";
import type { CoachRpcServerInput } from "../src/daemon/rpc-server.js";
import type { LocalCoachLifecycle } from "../src/local-runner.js";
import { runCoachServe, type CoachServeDependencies } from "../src/serve.js";

const healthFailure = new Error("synthetic health failure");

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness(options: { readonly healthFails?: boolean } = {}) {
  const trace: string[] = [];
  const bound = deferred();
  const baseInvocations = createInvocationCoordinator();
  let reopenCalls = 0;
  const invocations: InvocationCoordinator = {
    ...baseInvocations,
    closeAdmission() {
      trace.push("admission-close");
      const raw = baseInvocations.closeAdmission();
      const fence: AdmissionFence = {
        async drain() {
          trace.push("drain:start");
          await raw.drain();
          trace.push("drain:end");
        },
        reopen() {
          reopenCalls += 1;
          return raw.reopen();
        },
        seal() {
          trace.push("admission-seal");
          raw.seal();
        },
      };
      return fence;
    },
  };

  let healthy = true;
  const healthState = {
    get healthy() {
      return healthy;
    },
    setHealthy(value: boolean) {
      healthy = value;
      trace.push(`health:${String(value)}`);
      if (options.healthFails === true) throw healthFailure;
    },
  };
  const bindingClose = vi.fn(async () => {
    trace.push("binding-close");
  });
  const rpcClose = vi.fn(async () => {
    trace.push("rpc-close");
  });
  const lifecycle = {
    home: {
      root: "/synthetic/athlete",
      storeDir: "/synthetic/athlete/store",
      archiveDir: "/synthetic/athlete/archive",
      configDir: "/synthetic/athlete/config",
    },
    engine: {},
    operations: {},
    spendMeter: { getSpendSummary: vi.fn(), setDailySpendCap: vi.fn() },
    confirmations: {},
    listener: {
      async bind() {
        trace.push("binding-open");
        bound.resolve();
        return { port: 42_001, close: bindingClose };
      },
    },
    startInitialRefresh: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  } as unknown as LocalCoachLifecycle;
  const dependencies = {
    ensureToken: vi.fn(async () => ({
      path: "/synthetic/athlete/config/daemon.token",
      value: "x".repeat(43),
    })),
    createRpcServer: vi.fn((_input: CoachRpcServerInput) => ({
      handleUpgrade: vi.fn(),
      shutdownRequested: new Promise<void>(() => {}),
      close: rpcClose,
    })),
    createHealthzHandler: vi.fn(() => vi.fn()),
    createHealthState: vi.fn(() => healthState),
    createInvocations: vi.fn(() => invocations),
  } as unknown as CoachServeDependencies;

  return {
    input: { lifecycle, appVersion: "1.2.3" },
    dependencies,
    trace,
    bound: bound.promise,
    invocations: baseInvocations,
    reopenCalls: () => reopenCalls,
    healthState,
    rpcClose,
    bindingClose,
  };
}

describe("runCoachServe shutdown ordering", () => {
  it("finishes admitted work and refuses new work before the transport closes", async () => {
    const controller = new AbortController();
    const test = harness();
    const result = runCoachServe({ ...test.input, signal: controller.signal }, test.dependencies);
    await test.bound;
    const work = deferred();
    const admitted = test.invocations.reserve({ key: "desktop" }).run(async () => {
      await work.promise;
      test.trace.push("work:done");
    });

    controller.abort();
    await vi.waitFor(() => expect(test.trace).toContain("drain:start"));
    expect(test.healthState.healthy).toBe(false);
    expect(() => test.invocations.reserve()).toThrow(DaemonAdmissionClosedError);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(test.bindingClose).not.toHaveBeenCalled();
    expect(test.rpcClose).not.toHaveBeenCalled();

    work.resolve();
    await admitted;
    await expect(result).resolves.toBe(EXIT_SUCCESS);
    expect(test.reopenCalls()).toBe(0);
    expect(test.trace).toEqual([
      "binding-open",
      "admission-close",
      "admission-seal",
      "health:false",
      "drain:start",
      "work:done",
      "drain:end",
      "binding-close",
      "rpc-close",
    ]);
  });

  it("seals admission, drains and finishes cleanup when an earlier step fails", async () => {
    const controller = new AbortController();
    const test = harness({ healthFails: true });
    const result = runCoachServe({ ...test.input, signal: controller.signal }, test.dependencies);
    await test.bound;
    controller.abort();

    await expect(result).rejects.toBe(healthFailure);
    expect(test.reopenCalls()).toBe(0);
    expect(() => test.invocations.reserve()).toThrow(DaemonAdmissionClosedError);
    expect(test.trace).toEqual([
      "binding-open",
      "admission-close",
      "admission-seal",
      "health:false",
      "drain:start",
      "drain:end",
      "binding-close",
      "rpc-close",
    ]);
  });
});
