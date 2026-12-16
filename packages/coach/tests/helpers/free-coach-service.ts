import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  FreeCoachEvent,
  FreeCoachSignInOutcome,
  LlmProvider,
  UsageEvent,
} from "@enduragent/coach-contract";
import type { FreeCoachKeyRead } from "../../src/free-coach/key-status.js";
import { createFreeCoachRecordStore } from "../../src/free-coach/record.js";
import {
  createFreeCoachService,
  type FreeCoachService,
  type FreeCoachServiceInput,
} from "../../src/free-coach/service.js";
import type { RuntimeAiAccess } from "../../src/runtime-credential-configured.js";

export const FREE_COACH_KEY = `sk-or-v1-${"0".repeat(64)}`;
export const START = Date.parse("1998-03-01T08:00:00.000Z");
export const TEST_CREDITS_PER_USD = 7;
export const TEST_STARTER_CREDITS = 13;

export const usdFor = (credits: number): number => credits / TEST_CREDITS_PER_USD;

const folders: string[] = [];
const services: FreeCoachService[] = [];

export async function removeServiceFolders(): Promise<void> {
  for (const service of services.splice(0)) {
    service.close();
    await service.settled().catch(() => undefined);
  }
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export function serviceFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "free-coach-service-"));
  folders.push(folder);
  return folder;
}

export interface FakeRuntime {
  provider: LlmProvider;
  model: string;
  baseUrl: string;
  key: string;
}

export function fakeAccess(runtime: FakeRuntime): () => RuntimeAiAccess {
  return () => ({
    configured: () => runtime.key.length > 0,
    identity: () =>
      runtime.key.length > 0
        ? { provider: runtime.provider, access: `access-${runtime.key.length}` }
        : null,
    selection: () => ({
      provider: runtime.provider,
      model: runtime.model,
      baseUrl: runtime.baseUrl,
    }),
    freeCoachKey: () =>
      runtime.provider === "enduragent-free" && runtime.key.length > 0 ? runtime.key : null,
  });
}

export function freeCoachRuntime(): FakeRuntime {
  return {
    provider: "enduragent-free",
    model: "vendor/free-coach-model",
    baseUrl: "http://127.0.0.1:9/api/v1",
    key: FREE_COACH_KEY,
  };
}

export interface ServiceHarnessOptions {
  readonly folder?: string;
  readonly runtime?: FakeRuntime;
  readonly reads?: FreeCoachKeyRead[];
  readonly usage?: { record(event: UsageEvent): void } | null;
  readonly readCatalog?: FreeCoachServiceInput["readCatalog"];
  readonly configureRuntime?: FreeCoachServiceInput["configureRuntime"];
}

export function serviceHarness(options: ServiceHarnessOptions = {}) {
  const folder = options.folder ?? serviceFolder();
  const runtime = options.runtime ?? freeCoachRuntime();
  const clock = { ms: START };
  const reads: FreeCoachKeyRead[] = [...(options.reads ?? [])];
  const asked: { key: string; baseUrl: string }[] = [];
  const recorded: UsageEvent[] = [];
  let pendingRead: ((read: FreeCoachKeyRead) => void) | null = null;
  let holdReads = false;
  const usage =
    options.usage === null
      ? undefined
      : (options.usage ?? { record: (event: UsageEvent) => void recorded.push(event) });
  const service: FreeCoachService = createFreeCoachService({
    access: fakeAccess(runtime),
    records: createFreeCoachRecordStore(folder),
    readKey: async ({ key, baseUrl }) => {
      asked.push({ key, baseUrl });
      if (holdReads) return new Promise((resolve) => (pendingRead = resolve));
      return reads.shift() ?? { kind: "failed" };
    },
    prices: async () => null,
    readCatalog: options.readCatalog ?? (async () => null),
    ...(options.configureRuntime === undefined
      ? {}
      : { configureRuntime: options.configureRuntime }),
    ...(usage === undefined ? {} : { usage }),
    changed: () => undefined,
    now: () => clock.ms,
    wait: async () => undefined,
    failed: (error) => {
      throw error;
    },
  });
  services.push(service);
  const act = (event: FreeCoachEvent) => service.act(event);
  const signIn = async (outcome: FreeCoachSignInOutcome) => {
    await act({ kind: "sign-in-started" });
    return act({ kind: "sign-in-ended", outcome });
  };
  return {
    folder,
    runtime,
    clock,
    reads,
    asked,
    recorded,
    service,
    act,
    signIn,
    names: () => recorded.map(({ name }) => name),
    holdNextRead: () => {
      holdReads = true;
    },
    answerHeldRead: (read: FreeCoachKeyRead) => {
      holdReads = false;
      pendingRead?.(read);
      pendingRead = null;
    },
    settled: () => service.settled(),
  };
}

export const usd = (credits: number): FreeCoachKeyRead => ({
  kind: "balance",
  usd: usdFor(credits),
});
