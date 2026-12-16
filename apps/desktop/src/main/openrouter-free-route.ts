import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import type { CredentialRuntimeApplication } from "./credential-runtime.js";
import {
  decideOpenRouterFreeRoute,
  type FreeModelOfferReason,
  type OpenRouterCreditStatus,
  type OpenRouterFreeConsent,
} from "@enduragent/core";
import { durableAtomicReplace } from "./durable-atomic-replace.js";

export const OPENROUTER_FREE_ROUTE_FILE_NAME = "openrouter-free-route.json";
const FILE_MODE = 0o600;
const MAX_FILE_BYTES = 1_024;
const CREDIT_STATUSES: ReadonlySet<string> = new Set(["paid", "never-paid", "unknown"]);

export interface OpenRouterFreeRouteView {
  readonly credit: OpenRouterCreditStatus;
  readonly inUse: boolean;
  readonly offer: FreeModelOfferReason | null;
}

export const OPENROUTER_FREE_ROUTE_SIGNED_OUT: OpenRouterFreeRouteView = Object.freeze({
  credit: "unknown",
  inUse: false,
  offer: null,
});

interface StoredConsent extends OpenRouterFreeConsent {
  readonly key: string;
}

export interface OpenRouterFreeConsentStore {
  load(): Promise<StoredConsent | null>;
  save(consent: StoredConsent): Promise<boolean>;
  forget(): Promise<boolean>;
}

export function openRouterKeyFingerprint(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 32);
}

function parseConsent(text: string): StoredConsent | null {
  if (text.length > MAX_FILE_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  if (keys !== "acceptedWhile,key,schemaVersion" || record.schemaVersion !== 1) return null;
  const { key, acceptedWhile } = record;
  if (typeof key !== "string" || !/^[0-9a-f]{32}$/u.test(key)) return null;
  if (typeof acceptedWhile !== "string" || !CREDIT_STATUSES.has(acceptedWhile)) return null;
  return { key, acceptedWhile: acceptedWhile as OpenRouterCreditStatus };
}

export function createOpenRouterFreeConsentStore(root: string): OpenRouterFreeConsentStore {
  const path = join(root, OPENROUTER_FREE_ROUTE_FILE_NAME);
  return {
    async load() {
      try {
        return parseConsent(await readFile(path, "utf8"));
      } catch {
        return null;
      }
    },
    async save(consent) {
      const contents = `${JSON.stringify({ schemaVersion: 1, ...consent })}\n`;
      const outcome = await durableAtomicReplace({
        root,
        fileName: OPENROUTER_FREE_ROUTE_FILE_NAME,
        contents,
        mode: FILE_MODE,
      }).catch(() => ({ state: "not-committed" as const }));
      return outcome.state === "durably-committed";
    },
    forget: () =>
      rm(path, { force: true }).then(
        () => true,
        () => false,
      ),
  };
}

export async function withOpenRouterFreeRoute(
  store: OpenRouterFreeConsentStore,
  request: ConfigureRuntimeRpcParams,
): Promise<ConfigureRuntimeRpcParams> {
  const llm = request.llm;
  if (llm === undefined) return request;
  if (llm.clear_credential === true) return request;
  if (llm.provider !== undefined && llm.provider !== "openrouter") return request;
  const consent = await store.load();
  if (consent === null) return request;
  if (
    llm.provider === "openrouter" &&
    llm.api_key !== undefined &&
    openRouterKeyFingerprint(llm.api_key) !== consent.key
  ) {
    await store.forget();
    return request;
  }
  return { ...request, llm: { ...llm, free_route: true } };
}

export function forgettingOpenRouterConsent<Credential extends string, Result>(
  store: OpenRouterFreeConsentStore,
  clear: (credential: Credential) => Promise<Result>,
): (credential: Credential) => Promise<Result> {
  return async (credential) => {
    if (credential === "openrouter") await store.forget();
    return clear(credential);
  };
}

export interface OpenRouterFreeRouteDependencies {
  readonly store: OpenRouterFreeConsentStore;
  readonly readStoredKey: () => Promise<string | undefined>;
  readonly readCreditStatus: (key: string) => Promise<OpenRouterCreditStatus>;
  readonly applyRoute: () => Promise<boolean>;
}

export interface OpenRouterFreeRouteController {
  view(): Promise<OpenRouterFreeRouteView>;
  accept(): Promise<OpenRouterFreeRouteView | null>;
  creditsPageOpened(): void;
}

type StoredKey = { readonly kind: "key"; readonly key: string } | { readonly kind: "none" };

const NO_KEY: StoredKey = Object.freeze({ kind: "none" });

function offerReason(credit: OpenRouterCreditStatus): FreeModelOfferReason | null {
  const decision = decideOpenRouterFreeRoute({
    creditStatus: credit,
    consent: null,
    failure: "payment_required",
  });
  return decision.kind === "offer-free" ? decision.reason : null;
}

export function createOpenRouterFreeRoute(
  dependencies: OpenRouterFreeRouteDependencies,
): OpenRouterFreeRouteController {
  const { store } = dependencies;
  let creditsOpened = false;
  let applyPending = false;
  let pending: Promise<unknown> = Promise.resolve();

  const oneAtATime = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = pending.then(operation);
    pending = Promise.allSettled([result]);
    return result;
  };

  const storedKey = (): Promise<StoredKey> =>
    dependencies.readStoredKey().then(
      (key): StoredKey => (key === undefined ? NO_KEY : { kind: "key", key }),
      (): StoredKey => NO_KEY,
    );
  const creditOf = (key: string): Promise<OpenRouterCreditStatus> =>
    dependencies.readCreditStatus(key).catch((): OpenRouterCreditStatus => "unknown");
  const apply = async (): Promise<boolean> => {
    const applied = await dependencies.applyRoute().catch(() => false);
    applyPending = !applied;
    return applied;
  };

  return {
    view: () =>
      oneAtATime(async () => {
        const returnedFromCredits = creditsOpened;
        creditsOpened = false;
        const stored = await storedKey();
        if (stored.kind === "none") return OPENROUTER_FREE_ROUTE_SIGNED_OUT;
        const { key } = stored;
        const credit = await creditOf(key);
        const consent = await store.load();
        const keep =
          consent !== null &&
          consent.key === openRouterKeyFingerprint(key) &&
          !(returnedFromCredits && consent.acceptedWhile !== "never-paid") &&
          decideOpenRouterFreeRoute({ creditStatus: credit, consent }).kind === "use-free";
        if (consent !== null && !keep) {
          await store.forget();
          await apply();
        } else if (applyPending) {
          await apply();
        }
        return { credit, inUse: keep, offer: keep ? null : offerReason(credit) };
      }),
    accept: () =>
      oneAtATime(async () => {
        creditsOpened = false;
        const stored = await storedKey();
        if (stored.kind === "none") return null;
        const { key } = stored;
        const credit = await creditOf(key);
        const saved = await store.save({
          key: openRouterKeyFingerprint(key),
          acceptedWhile: credit,
        });
        if (!saved) return null;
        if (!(await apply())) {
          await store.forget();
          return null;
        }
        return { credit, inUse: true, offer: null };
      }),
    creditsPageOpened() {
      creditsOpened = true;
    },
  };
}

type ConfigureRuntime = (request: ConfigureRuntimeRpcParams, signal?: AbortSignal) => Promise<void>;

export interface OpenRouterFreeRouteWiring extends Pick<
  OpenRouterFreeRouteDependencies,
  "store" | "applyRoute"
> {
  routing(configure: ConfigureRuntime): ConfigureRuntime;
  clearing<Credential extends string, Result>(
    clear: (credential: Credential) => Promise<Result>,
  ): (credential: Credential) => Promise<Result>;
}

export function openRouterFreeRouteWiring(
  root: string,
  readyCredentials: () => CredentialRuntimeApplication | undefined,
): OpenRouterFreeRouteWiring {
  const store = createOpenRouterFreeConsentStore(root);
  return {
    store,
    applyRoute: async () =>
      (await readyCredentials()?.applyExistingLlmSelection("openrouter", {
        llm: { free_route: false },
      })) ?? false,
    routing: (configure) => async (request, signal) =>
      configure(await withOpenRouterFreeRoute(store, request), signal),
    clearing: (clear) => forgettingOpenRouterConsent(store, clear),
  };
}
