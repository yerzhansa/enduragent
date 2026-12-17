import { isDeepStrictEqual } from "node:util";
import {
  FREE_COACH_PROVIDER,
  type ChatActResult,
  type ConfigureRuntimeRpcParams,
  type ConfigureRuntimeRpcResult,
  type FreeCoachCatalogAnswer,
  type FreeCoachEvent,
  type FreeCoachView,
} from "@enduragent/coach-contract";
import type { UsageEventRecorder } from "@enduragent/core";
import type { FreeCoachBlockedHold, FreeCoachPort } from "@enduragent/engine";
import type { RuntimeAiAccess } from "../runtime-credential-configured.js";
import { createBalanceReads } from "./balance.js";
import type { FreeCoachKeyRead } from "./key-status.js";
import {
  freeCoachBlockedHold,
  freeCoachView,
  startFreeCoachMachine,
  stepFreeCoach,
  wholeCredits,
  type FreeCoachInput,
  type FreeCoachRead,
  type FreeCoachRuntime,
} from "./machine.js";
import { createModelApply } from "./model-apply.js";
import type { FreeCoachRecordStore } from "./record.js";
import { outOfCreditsThreshold, type FreeCoachPrices } from "./threshold.js";

export interface FreeCoachServiceInput {
  readonly access: () => RuntimeAiAccess;
  readonly records: FreeCoachRecordStore;
  readonly readKey: (request: {
    readonly key: string;
    readonly baseUrl: string;
  }) => Promise<FreeCoachKeyRead>;
  readonly prices: (model: string | null) => Promise<FreeCoachPrices | null>;
  readonly readCatalog: (origin: string | null) => Promise<FreeCoachCatalogAnswer | null>;
  readonly configureRuntime?: (
    request: ConfigureRuntimeRpcParams,
  ) => Promise<ConfigureRuntimeRpcResult>;
  readonly usage?: UsageEventRecorder;
  readonly changed: () => void;
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
  readonly failed: (error: unknown) => void;
}

export interface FreeCoachService {
  readonly enginePort: FreeCoachPort;
  act(event: FreeCoachEvent): Promise<ChatActResult>;
  view(): FreeCoachView;
  blockedHold(): FreeCoachBlockedHold | null;
  start(): void;
  settled(): Promise<void>;
  close(): void;
}

const ACCEPTED = { status: "accepted" } as const;
const REFUSED = { status: "refused", reason: "changed" } as const;

export function createFreeCoachService(input: FreeCoachServiceInput): FreeCoachService {
  let machine = startFreeCoachMachine(input.records.read());
  let modelUpdate: FreeCoachView["modelUpdate"] = null;
  let failedModel: string | null = null;
  let retriedModel: string | null = null;
  let creditsOrigin: string | null = null;
  let sent: Promise<void> = Promise.resolve();
  let issued = 0;
  let named: { readonly key: string; readonly id: string } | null = null;

  const keyIdOf = (key: string | null): string | null => {
    if (key === null) {
      named = null;
      return null;
    }
    if (named?.key === key) return named.id;
    issued += 1;
    named = { key, id: `key-${issued}` };
    return named.id;
  };

  const selection = () => input.access().selection();
  const selectsFreeCoach = () => selection().provider === FREE_COACH_PROVIDER;
  const runtime = (): FreeCoachRuntime => {
    const access = input.access();
    const { provider } = access.selection();
    const working = provider === FREE_COACH_PROVIDER || access.configured();
    return { provider: working ? provider : null, keyId: keyIdOf(access.freeCoachKey()) };
  };
  const storedKey = () => input.access().freeCoachKey();
  const readable = () => machine.flow === null && storedKey() !== null && selectsFreeCoach();

  const step = (event: FreeCoachInput): boolean => {
    const now = new Date(input.now()).toISOString();
    const result = stepFreeCoach(machine, event, { runtime: runtime(), now });
    const persisted = isDeepStrictEqual(result.machine.record, machine.record)
      ? Promise.resolve(true)
      : input.records.write(result.machine.record).then(
          () => true,
          (error: unknown) => {
            input.failed(error);
            return false;
          },
        );
    machine = result.machine;
    const { fired } = result;
    sent = sent.then(async () => {
      if (!(await persisted)) return;
      for (const name of fired) input.usage?.record({ name });
    });
    input.changed();
    return result.accepted;
  };

  const keyRead = async (key: string | null): Promise<FreeCoachRead> => {
    const { baseUrl } = input.access().selection();
    const unknownRate = machine.record.creditsPerUsd === null;
    if (key === null || baseUrl === null || unknownRate) return { kind: "failed" };
    const read = await input.readKey({ key, baseUrl });
    if (read.kind !== "balance") return read;
    const perUsd = machine.record.creditsPerUsd;
    if (perUsd === null) return { kind: "failed" };
    return { kind: "credits", credits: wholeCredits(read.usd, perUsd) };
  };

  const reads = createBalanceReads({
    now: input.now,
    key: storedKey,
    read: keyRead,
    apply: (read, startedAt, key) => {
      const at = new Date(startedAt).toISOString();
      step({ kind: "balance", read, startedAt: at, keyId: keyIdOf(key) });
    },
    failed: input.failed,
  });

  const configure = input.configureRuntime;
  const models = createModelApply({
    configure: (request) =>
      configure === undefined ? Promise.reject(new Error("no runtime port")) : configure(request),
    stillFreeCoach: selectsFreeCoach,
    wait: input.wait,
    update: (state) => {
      modelUpdate = state;
      input.changed();
    },
    failed: input.failed,
  });

  const blockedHold = (): FreeCoachBlockedHold | null => {
    const held = freeCoachBlockedHold(machine, runtime());
    if (held !== null) return held;
    const { provider, model } = selection();
    const waiting = modelUpdate === "applying" && provider === FREE_COACH_PROVIDER;
    return waiting && failedModel !== null && model === failedModel ? "model" : null;
  };

  const enginePort: FreeCoachPort = {
    async paymentRequired({ promptTokens }) {
      const key = storedKey();
      const read = await keyRead(key);
      const prices = await input.prices(selection().model);
      const { creditsPerUsd } = machine.record;
      const threshold = outOfCreditsThreshold({ creditsPerUsd, prices, promptTokens });
      step({ kind: "credit-check", read, threshold, keyId: keyIdOf(key) });
      if (read.kind !== "credits" || read.credits > threshold) return "unavailable";
      return read.credits === 0 ? "used-up" : "not-enough";
    },
    async modelFailed({ model }) {
      const catalog = await input.readCatalog(creditsOrigin);
      if (catalog === null) return "unchanged";
      step({ kind: "main", event: { kind: "catalog", ...catalog, creditsOrigin } });
      if (catalog.model === model || configure === undefined) return "unchanged";
      const firstRetry = model !== retriedModel;
      failedModel = model;
      if (firstRetry) retriedModel = catalog.model;
      models.apply(catalog.model);
      return firstRetry ? "changed" : "unchanged";
    },
    keyRefused({ key }) {
      step({ kind: "turn-refused", keyId: keyIdOf(key) });
    },
    replyFinished({ costUsd }) {
      if (!selectsFreeCoach()) return;
      retriedModel = null;
      if (costUsd !== undefined) step({ kind: "reply", costUsd });
      reads.readNow();
    },
    blockedHold,
  };

  return {
    enginePort,
    async act(event) {
      if (event.kind === "focus") {
        if (readable()) reads.focus();
        return ACCEPTED;
      }
      if (event.kind === "catalog") creditsOrigin = event.creditsOrigin;
      if (!step({ kind: "main", event })) {
        console.warn(JSON.stringify({ event: "free_coach_event_ignored", kind: event.kind }));
        return REFUSED;
      }
      const ended = event.kind === "sign-in-ended" ? event.outcome.status : null;
      if ((ended === "granted" || ended === "rotated") && readable()) reads.readNow();
      return ACCEPTED;
    },
    view: () => freeCoachView(machine, runtime(), modelUpdate),
    blockedHold,
    start() {
      if (readable()) reads.readNow();
    },
    async settled() {
      await reads.settled();
      await models.settled();
      await sent;
    },
    close() {
      models.close();
    },
  };
}
