import {
  FREE_COACH_PROVIDER,
  FREE_COACH_SIGN_IN_LINE_CREDITS,
  type FreeCoachGrantAnswer,
  type FreeCoachKeySaveRefusal,
  type FreeCoachMainEvent,
  type FreeCoachSignInOutcome,
  type FreeCoachSignInPhase,
  type LlmProvider,
} from "@enduragent/coach-contract";
import type {
  FreeCoachCreditsClient,
  FreeCoachCreditsFailure,
  FreeCoachGoogleCode,
} from "@enduragent/core";
import type { CredentialDeleteResult, CredentialVault } from "../credential-vault.js";
import type { DesktopMainUsageEvent } from "../desktop-usage.js";
import type { FreeCoachLinkResult } from "./coach-link.js";
import { freeCoachOffered, type FreeCoachEndpoints } from "./endpoints.js";
import type { FreeCoachErasePending } from "./erase-pending.js";
import { signInWithGoogle, type GoogleSignIn } from "./google-sign-in.js";
import {
  readFreeCoachSelection,
  type FreeCoachRuntimePort,
  type FreeCoachSelection,
} from "./runtime-port.js";
import {
  freeCoachKeyRequest,
  freeCoachModelRequest,
  freeCoachVaultSelection,
} from "./runtime-request.js";
import {
  REAL_RUNTIME_RETRY_CLOCK,
  RUNTIME_RETRY_LIMIT_MS,
  applyAttempt,
  deleteAttempt,
  retryRuntimeStep,
  type RuntimeRetryClock,
  type RuntimeRetryOutcome,
} from "./runtime-retry.js";
import type { FreeCoachSwitchCommit } from "./switch-commit.js";

export type FreeCoachSignInResult =
  | { readonly status: FreeCoachSignInOutcome["status"] | "reopened" }
  | { readonly status: "refused"; readonly reason: "not-offered" | "busy" };

export type FreeCoachSignOutResult =
  | { readonly status: "signed-out" }
  | { readonly status: "refused"; readonly reason: "busy" | "not-finished" };

export type FreeCoachDeleteOutcome = "erased" | "failed" | "canceled";

export type FreeCoachDeleteResult =
  | { readonly status: FreeCoachDeleteOutcome }
  | { readonly status: "refused"; readonly reason: "busy" };

export interface FreeCoachFlowsDependencies {
  readonly endpoints: FreeCoachEndpoints;
  readonly credits: FreeCoachCreditsClient;
  readonly vault: Pick<
    CredentialVault,
    "writeCredential" | "deleteCredential" | "retryFailed" | "credentialStatuses"
  >;
  readonly readStoredKey: () => Promise<string | undefined>;
  readonly runtime: () => FreeCoachRuntimePort | undefined;
  readonly switchCommit: Pick<FreeCoachSwitchCommit, "launchRule" | "storeKey">;
  readonly erasePending: FreeCoachErasePending;
  readonly send: (event: FreeCoachMainEvent) => Promise<FreeCoachLinkResult>;
  readonly usage: { record(event: DesktopMainUsageEvent): void };
  readonly openBrowser: (url: string) => Promise<void>;
  readonly clock?: RuntimeRetryClock;
  readonly google?: GoogleSignIn;
  readonly signInTimeoutMs?: number;
}

export interface FreeCoachFlows {
  offered(): boolean;
  signIn(): Promise<FreeCoachSignInResult>;
  cancel(): boolean;
  reopen(): Promise<boolean>;
  signOut(): Promise<FreeCoachSignOutResult>;
  deleteAccount(): Promise<FreeCoachDeleteResult>;
  readCatalog(): Promise<boolean>;
  launch(): Promise<void>;
}

interface Attempt {
  readonly kind: "sign-in" | "delete" | "sign-out";
  readonly abort: AbortController;
  authorizeUrl: string | null;
  phase: FreeCoachSignInPhase | null;
}

interface Finished<Outcome> {
  readonly outcome: Outcome;
  readonly after?: () => void;
}

type StoredKey =
  | { readonly refused: FreeCoachKeySaveRefusal }
  | "applied"
  | "applied-on-retry"
  | "not-applied";

const KEPT: Finished<FreeCoachSignInOutcome> = { outcome: { status: "noCreditsKept" } };
const UNCHANGED: Finished<FreeCoachSignInOutcome> = { outcome: { status: "noCreditsUnchanged" } };
const UNREAD_LANE: Finished<FreeCoachSignInOutcome> = {
  outcome: { status: "not-saved", refusal: "runtime-unavailable" },
};

type UnfinishedSignIn = Exclude<
  FreeCoachSignInOutcome["status"],
  "granted" | "rotated" | "not-saved"
>;

function signInFailure(failure: FreeCoachCreditsFailure): UnfinishedSignIn {
  if (failure.kind === "canceled") return "canceled";
  if (failure.kind === "invalid-input") return "failed";
  if (failure.kind !== "error") return "unavailable";
  if (failure.code === "grants_paused") return "paused";
  if (failure.code === "rate_limited") return "rate-limited";
  if (failure.code === "unavailable") return "unavailable";
  return "failed";
}

function anotherLane(provider: LlmProvider | undefined): boolean {
  return provider !== undefined && provider !== FREE_COACH_PROVIDER;
}

function slotGone(removed: RuntimeRetryOutcome<CredentialDeleteResult>): boolean {
  if (removed.status !== "done") return false;
  const result = removed.value;
  return (
    result.status === "deleted" || (result.status === "refused" && result.reason === "not-found")
  );
}

export function createFreeCoachFlows(dependencies: FreeCoachFlowsDependencies): FreeCoachFlows {
  const clock = dependencies.clock ?? REAL_RUNTIME_RETRY_CLOCK;
  const google = dependencies.google ?? signInWithGoogle;
  const lifetime = new AbortController();
  const { endpoints, credits, vault, send, usage, erasePending } = dependencies;
  let running: Attempt | null = null;
  let catalogRead: Promise<void> | null = null;

  const begin = (kind: Attempt["kind"]): Attempt => {
    const attempt: Attempt = {
      kind,
      abort: new AbortController(),
      authorizeUrl: null,
      phase: null,
    };
    running = attempt;
    return attempt;
  };
  const release = (attempt: Attempt): void => {
    if (running === attempt) running = null;
  };
  const report = (event: FreeCoachMainEvent): void => {
    void send(event);
  };
  const openQuietly = async (url: string): Promise<boolean> => {
    try {
      await dependencies.openBrowser(url);
      return true;
    } catch {
      return false;
    }
  };
  const repairVaultState = async (): Promise<void> => {
    try {
      await vault.retryFailed();
    } catch {
      return;
    }
  };

  const readSelection = (): Promise<FreeCoachSelection> =>
    readFreeCoachSelection(dependencies.runtime(), () => vault.credentialStatuses());

  const onRuntime = (
    step: (runtime: FreeCoachRuntimePort) => Promise<unknown>,
  ): Promise<RuntimeRetryOutcome<void>> =>
    retryRuntimeStep(
      applyAttempt(async () => {
        const runtime = dependencies.runtime();
        if (runtime === undefined) throw new TypeError("runtime not ready");
        await step(runtime);
      }),
      { clock, limitMs: RUNTIME_RETRY_LIMIT_MS, signal: lifetime.signal },
    );

  const apply = (
    request: Parameters<FreeCoachRuntimePort["applyExplicit"]>[0],
  ): Promise<RuntimeRetryOutcome<void>> => onRuntime((runtime) => runtime.applyExplicit(request));

  const updateFreeCoachModel = (model: string): Promise<RuntimeRetryOutcome<void>> =>
    onRuntime((runtime) =>
      runtime.applyExistingLlmSelection(FREE_COACH_PROVIDER, freeCoachModelRequest(model)),
    );

  const removeSlot = (
    limitMs: number | null,
  ): Promise<RuntimeRetryOutcome<CredentialDeleteResult>> =>
    retryRuntimeStep(
      deleteAttempt(() => vault.deleteCredential(FREE_COACH_PROVIDER)),
      { clock, limitMs, signal: lifetime.signal },
    );

  const googleStep = <Result>(
    attempt: Attempt,
    onPhase: (phase: FreeCoachSignInPhase) => void,
    exchange: (code: FreeCoachGoogleCode) => Promise<Result>,
  ) => {
    const clientId = endpoints.googleClientId;
    if (clientId === null) return Promise.resolve({ kind: "not-finished" as const });
    return google<Result>({
      clientId,
      openExternal: dependencies.openBrowser,
      signal: AbortSignal.any([attempt.abort.signal, lifetime.signal]),
      onAuthorizeUrl: (url) => {
        attempt.authorizeUrl = url;
      },
      onPhase: (phase) => {
        attempt.phase = phase;
        onPhase(phase);
      },
      ...(dependencies.signInTimeoutMs === undefined
        ? {}
        : { timeoutMs: dependencies.signInTimeoutMs }),
      exchange,
    });
  };

  const grantOutcome = async (
    answer: Exclude<FreeCoachGrantAnswer, { status: "noCredits" }>,
  ): Promise<Finished<FreeCoachSignInOutcome>> => {
    if (answer.status === "rotated" && answer.remainingCredits <= FREE_COACH_SIGN_IN_LINE_CREDITS) {
      let selection: FreeCoachSelection;
      try {
        selection = await readSelection();
      } catch {
        return UNREAD_LANE;
      }
      if (anotherLane(selection.provider)) return KEPT;
    }
    const stored = await dependencies.switchCommit.storeKey(async (): Promise<StoredKey> => {
      const written = await vault.writeCredential({
        slot: FREE_COACH_PROVIDER,
        value: answer.key,
        selection: freeCoachVaultSelection(answer.model),
      });
      if (written.status !== "configured") return { refused: written.reason };
      await erasePending.forget();
      if (written.runtimeReady) return "applied";
      const applied = await apply(freeCoachKeyRequest(answer.key, answer.model));
      return applied.status === "done" ? "applied-on-retry" : "not-applied";
    });
    if (typeof stored === "object") {
      return { outcome: { status: "not-saved", refusal: stored.refused } };
    }
    if (stored === "not-applied") {
      return {
        outcome: { status: "not-switched" },
        after: () => dependencies.switchCommit.launchRule(),
      };
    }
    usage.record({ name: "provider_connected", properties: { provider: FREE_COACH_PROVIDER } });
    return {
      outcome: {
        status: answer.status,
        remainingCredits: answer.remainingCredits,
        creditsPerUsd: answer.creditsPerUsd,
      },
      ...(stored === "applied" ? {} : { after: () => void repairVaultState() }),
    };
  };

  const noCreditsOutcome = async (model: string): Promise<Finished<FreeCoachSignInOutcome>> => {
    let selection: FreeCoachSelection;
    try {
      selection = await readSelection();
    } catch {
      return UNCHANGED;
    }
    if (anotherLane(selection.provider)) return KEPT;
    if (selection.provider === FREE_COACH_PROVIDER) {
      if (!slotGone(await removeSlot(RUNTIME_RETRY_LIMIT_MS))) return UNCHANGED;
      if (selection.model === model) return { outcome: { status: "noCredits" } };
    }
    const applied = await apply(freeCoachModelRequest(model));
    return applied.status === "done" ? { outcome: { status: "noCredits" } } : UNCHANGED;
  };

  const runSignIn = async (attempt: Attempt): Promise<Finished<FreeCoachSignInOutcome>> => {
    report({ kind: "sign-in-started" });
    const signedIn = await googleStep(
      attempt,
      (phase) => report({ kind: "sign-in-phase", phase }),
      (code) => credits.grant(code, lifetime.signal),
    );
    if (signedIn.kind !== "exchanged") return { outcome: { status: signedIn.kind } };
    const granted = signedIn.value;
    if (!granted.ok) {
      const status = signInFailure(granted.failure);
      if (status === "paused") usage.record({ name: "free_grants_paused_shown" });
      return { outcome: { status } };
    }
    const answer = granted.answer;
    return answer.status === "noCredits" ? noCreditsOutcome(answer.model) : grantOutcome(answer);
  };

  const afterErased = async (): Promise<FreeCoachDeleteOutcome> => {
    await erasePending.save("remove-key");
    if (!slotGone(await removeSlot(null))) return "failed";
    usage.record({ name: "enduragent_account_erased" });
    await erasePending.save("tell-coach");
    return "erased";
  };

  const endDelete = (outcome: FreeCoachDeleteOutcome): void => {
    const told = send({ kind: "delete-ended", outcome });
    if (outcome !== "erased") return;
    void told.then((answer) => (answer === "accepted" ? erasePending.forget() : false));
  };

  const finishErase = async (): Promise<void> => {
    const step = await erasePending.read();
    if (step === null || running !== null) return;
    const attempt = begin("delete");
    try {
      if (step === "remove-key") {
        if (!slotGone(await removeSlot(RUNTIME_RETRY_LIMIT_MS))) return;
        usage.record({ name: "enduragent_account_erased" });
        await erasePending.save("tell-coach");
      }
      endDelete("erased");
    } finally {
      release(attempt);
    }
  };

  const runDelete = async (attempt: Attempt): Promise<FreeCoachDeleteOutcome> => {
    report({ kind: "delete-started" });
    let key: string | undefined;
    try {
      key = await dependencies.readStoredKey();
    } catch {
      key = undefined;
    }
    if (key !== undefined) {
      report({ kind: "delete-phase", phase: "erase-with-key" });
      const erased = await credits.erase({ key }, lifetime.signal);
      if (erased.ok) return afterErased();
      const failure = erased.failure;
      const unusable =
        failure.kind === "invalid-input" ||
        (failure.kind === "error" && failure.code === "unauthorized");
      if (!unusable) return "failed";
    }
    report({ kind: "delete-phase", phase: "google-for-erase" });
    const signedIn = await googleStep(
      attempt,
      () => undefined,
      (code) => {
        report({ kind: "delete-phase", phase: "erase-with-code" });
        return credits.erase(code, lifetime.signal);
      },
    );
    if (signedIn.kind === "canceled") return "canceled";
    if (signedIn.kind !== "exchanged" || !signedIn.value.ok) return "failed";
    return afterErased();
  };

  const runCatalog = async (): Promise<void> => {
    const read = await credits.readCatalog(lifetime.signal);
    if (!read.ok) return;
    const answer = read.answer;
    report({ kind: "catalog", ...answer, creditsOrigin: endpoints.catalogCreditsOrigin });
    let selection: FreeCoachSelection;
    try {
      selection = await readSelection();
    } catch {
      return;
    }
    if (selection.provider !== FREE_COACH_PROVIDER || selection.model === answer.model) return;
    await updateFreeCoachModel(answer.model);
  };

  const offered = (): boolean => freeCoachOffered(endpoints);

  const readCatalog = async (): Promise<boolean> => {
    if (!offered()) return false;
    if (catalogRead !== null) {
      await catalogRead;
      return false;
    }
    catalogRead = runCatalog();
    await catalogRead;
    return true;
  };

  return {
    offered,
    async signIn() {
      if (!offered()) return { status: "refused", reason: "not-offered" };
      const current = running;
      if (current?.kind === "sign-in") {
        if (current.authorizeUrl !== null && current.phase === "waiting-for-browser") {
          await openQuietly(current.authorizeUrl);
        }
        return { status: "reopened" };
      }
      if (current !== null) return { status: "refused", reason: "busy" };
      const attempt = begin("sign-in");
      let finished: Finished<FreeCoachSignInOutcome>;
      try {
        finished = await runSignIn(attempt);
      } finally {
        release(attempt);
      }
      report({ kind: "sign-in-ended", outcome: finished.outcome });
      finished.after?.();
      return { status: finished.outcome.status };
    },
    cancel() {
      const current = running;
      if (current === null || current.phase !== "waiting-for-browser") return false;
      current.abort.abort();
      return true;
    },
    async reopen() {
      const current = running;
      const url = current?.phase === "waiting-for-browser" ? current.authorizeUrl : null;
      return url === null ? false : openQuietly(url);
    },
    async signOut() {
      if (running !== null) return { status: "refused", reason: "busy" };
      const attempt = begin("sign-out");
      let removed: RuntimeRetryOutcome<CredentialDeleteResult>;
      try {
        removed = await removeSlot(RUNTIME_RETRY_LIMIT_MS);
      } finally {
        release(attempt);
      }
      if (!slotGone(removed)) return { status: "refused", reason: "not-finished" };
      report({ kind: "signed-out" });
      return { status: "signed-out" };
    },
    async deleteAccount() {
      if (running !== null) return { status: "refused", reason: "busy" };
      const attempt = begin("delete");
      let outcome: FreeCoachDeleteOutcome;
      try {
        outcome = await runDelete(attempt);
      } finally {
        release(attempt);
      }
      endDelete(outcome);
      return { status: outcome };
    },
    readCatalog,
    async launch() {
      await finishErase();
      dependencies.switchCommit.launchRule();
      if (!offered()) return;
      let selection: FreeCoachSelection;
      try {
        selection = await readSelection();
      } catch {
        return;
      }
      if (selection.provider === FREE_COACH_PROVIDER) await readCatalog();
    },
  };
}
