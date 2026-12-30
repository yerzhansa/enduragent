import { CoachClientCallTimeoutError } from "@enduragent/coach-client";
import type { IntervalsCredentialVerificationRefusalReason } from "@enduragent/coach-contract";
import type { createActiveIntervalsCredentialPreflight } from "./credential-runtime.js";
import {
  CredentialRuntimeRefusal,
  type CredentialVault,
  type DesktopCredentialSlot,
} from "./credential-vault.js";

export const INTERVALS_SIGN_IN_RETRY_DELAYS_MS: readonly number[] = [
  15_000,
  60_000,
  2 * 60_000,
  5 * 60_000,
  10 * 60_000,
  15 * 60_000,
];
export const INTERVALS_SIGN_IN_OFFLINE_RECHECK_MS = 15_000;
export const INTERVALS_SIGN_IN_REPLY_RECHECK_MS = 5_000;
export const INTERVALS_SIGN_IN_REPLY_WAIT_LIMIT_MS = 10 * 60_000;

const CHECK_WITHOUT_ANSWER: ReadonlySet<IntervalsCredentialVerificationRefusalReason> = new Set([
  "malformed-athlete-response",
  "store-unavailable",
  "validation-aborted",
  "validation-timeout",
  "validation-unavailable",
]);

const CHECK_FAILED = { reason: "validation-unavailable" } as const;

type Outcome = "works" | "met-reply" | "failed" | "refused-for-good";

type Plan =
  | { readonly kind: "after-reply"; readonly since: number }
  | { readonly kind: "slow"; readonly attempt: number };

type RetryState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "waiting";
      readonly plan: Plan;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  | { readonly kind: "retrying"; readonly plan: Plan; outcome?: Outcome }
  | { readonly kind: "closed" };

export interface IntervalsSignInRetry {
  observe<T>(
    slot: DesktopCredentialSlot,
    value: string,
    reapply: (approval?: string) => Promise<T>,
  ): Promise<T>;
  observeFirstSend<T>(slot: DesktopCredentialSlot, send: () => Promise<T>): Promise<T>;
  waitsForReply(): boolean;
}

interface PowerMonitorLike {
  on(event: "resume", listener: () => void): unknown;
  off(event: "resume", listener: () => void): unknown;
}

function failureOutcome(error: unknown): Exclude<Outcome, "works"> {
  if (error instanceof CoachClientCallTimeoutError) return "met-reply";
  if (!(error instanceof CredentialRuntimeRefusal)) return "failed";
  if (error.reason === "busy-replying") return "met-reply";
  return error.reason === "ownership-unavailable" ? "failed" : "refused-for-good";
}

function firstPlan(outcome: Outcome): Plan | undefined {
  if (outcome === "met-reply") return { kind: "after-reply", since: Date.now() };
  return outcome === "failed" ? { kind: "slow", attempt: 0 } : undefined;
}

function nextPlan(plan: Plan, outcome: Outcome): Plan | undefined {
  if (outcome === "works" || outcome === "refused-for-good") return undefined;
  if (plan.kind === "slow") return { kind: "slow", attempt: plan.attempt + 1 };
  const waitsOn =
    outcome === "met-reply" && Date.now() - plan.since < INTERVALS_SIGN_IN_REPLY_WAIT_LIMIT_MS;
  return waitsOn ? plan : { kind: "slow", attempt: 0 };
}

export function createIntervalsSignInRetry(
  input: {
    readonly vault: Pick<CredentialVault, "retryFailed">;
    readonly net: { isOnline(): boolean };
    readonly powerMonitor: PowerMonitorLike;
    readonly check: ReturnType<typeof createActiveIntervalsCredentialPreflight>;
    readonly onSettled?: () => void;
    readonly delaysMs?: readonly number[];
    readonly offlineRecheckMs?: number;
  },
  signal: AbortSignal,
): IntervalsSignInRetry {
  const delays = input.delaysMs ?? INTERVALS_SIGN_IN_RETRY_DELAYS_MS;
  const offlineRecheckMs = input.offlineRecheckMs ?? INTERVALS_SIGN_IN_OFFLINE_RECHECK_MS;
  let state: RetryState = { kind: "idle" };
  let approvalLost = false;

  const transition = (next: RetryState): void => {
    if (state.kind === "closed") return;
    if (state.kind === "waiting") clearTimeout(state.timer);
    state = next;
  };

  const wait = (plan: Plan, delay: number): void => {
    if (state.kind === "closed") return;
    transition({ kind: "waiting", plan, timer: setTimeout(() => void fire(plan), delay) });
  };

  const follow = (plan: Plan | undefined): void => {
    if (plan === undefined) {
      approvalLost = false;
      transition({ kind: "idle" });
    } else if (plan.kind === "after-reply") wait(plan, INTERVALS_SIGN_IN_REPLY_RECHECK_MS);
    else wait(plan, delays[Math.min(plan.attempt, delays.length - 1)] ?? offlineRecheckMs);
  };

  const currentPlan = (): Plan | undefined =>
    state.kind === "waiting" || state.kind === "retrying" ? state.plan : undefined;

  const settle = (next: Plan | undefined, outcome: Outcome): void => {
    const plan = currentPlan();
    follow(next);
    const waitEnded = plan?.kind === "after-reply" && next?.kind !== "after-reply";
    if (waitEnded || (plan !== undefined && outcome === "works")) input.onSettled?.();
  };

  const fire = async (plan: Plan): Promise<void> => {
    if (plan.kind === "slow" && !input.net.isOnline()) {
      wait(plan, offlineRecheckMs);
      return;
    }
    const attempt: RetryState & { kind: "retrying" } = { kind: "retrying", plan };
    transition(attempt);
    const outcome = await input.vault.retryFailed("intervals-icu").then(
      () => attempt.outcome ?? "refused-for-good",
      () => "failed" as const,
    );
    if (state !== attempt) return;
    settle(nextPlan(plan, outcome), outcome);
  };

  const resume = (): void => {
    if (state.kind !== "waiting") return;
    follow(firstPlan(state.plan.kind === "after-reply" ? "met-reply" : "failed"));
  };

  const close = (): void => {
    transition({ kind: "closed" });
    input.powerMonitor.off("resume", resume);
  };
  if (signal.aborted) close();
  else {
    signal.addEventListener("abort", close, { once: true });
    input.powerMonitor.on("resume", resume);
  }

  const watch = async <T>(
    slot: DesktopCredentialSlot,
    send: () => Promise<T>,
    record: (outcome: Outcome) => void,
  ): Promise<T> => {
    if (slot !== "intervals-icu") return await send();
    try {
      const result = await send();
      record("works");
      return result;
    } catch (error) {
      const outcome = failureOutcome(error);
      if (outcome === "met-reply") approvalLost = true;
      record(outcome);
      throw error;
    }
  };

  const withNewApproval = async <T>(
    value: string,
    reapply: (approval?: string) => Promise<T>,
  ): Promise<T> => {
    try {
      return await reapply();
    } catch (error) {
      const refused =
        error instanceof CredentialRuntimeRefusal && error.reason === "ownership-unavailable";
      if (!approvalLost || !refused) throw error;
      const checked = (await input.check(value, signal).catch(() => CHECK_FAILED)) ?? CHECK_FAILED;
      if ("reason" in checked) {
        approvalLost = CHECK_WITHOUT_ANSWER.has(checked.reason);
        throw error;
      }
      return await reapply(checked.approval);
    }
  };

  return {
    observe: (slot, value, reapply) =>
      watch(
        slot,
        () => (slot === "intervals-icu" ? withNewApproval(value, reapply) : reapply()),
        (outcome) => {
          if (state.kind === "retrying") state.outcome = outcome;
          else settle(firstPlan(outcome), outcome);
        },
      ),
    observeFirstSend: (slot, send) =>
      watch(slot, send, (outcome) => {
        if (outcome !== "refused-for-good") follow(firstPlan(outcome));
      }),
    waitsForReply: () => currentPlan()?.kind === "after-reply",
  };
}
