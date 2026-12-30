import type {
  IntervalsCredentialMutationRefusalReason,
  IntervalsCredentialMutationResult,
  IntervalsCredentialStatus,
  IntervalsSignInPhase,
} from "./bridge";
import type { CredentialRuntimeState, OnboardingErrorCode } from "./machine";

export interface IntervalsSignInSurface {
  readonly phase: IntervalsSignInPhase | "idle";
  readonly athleteName: string | null;
}

const INTERVALS_REFUSAL_ERRORS = {
  "sign-in-denied": "intervals-sign-in-denied",
  "sign-in-failed": "intervals-sign-in-failed",
  "sign-in-timed-out": "intervals-sign-in-timed-out",
  "sign-in-cancelled": null,
  "sign-in-unreachable": "intervals-sign-in-unreachable",
  "credential-rejected": "intervals-sign-in-rejected",
  "malformed-athlete-response": "intervals-validation-unavailable",
  "validation-timeout": "intervals-validation-unavailable",
  "validation-aborted": "intervals-validation-unavailable",
  "validation-unavailable": "intervals-validation-unavailable",
  "training-account-mismatch": "training-account-mismatch",
  "owner-unresolved": "intervals-owner-unavailable",
  "store-unavailable": "intervals-owner-unavailable",
  "encryption-unavailable": "encryption-unavailable",
  "unsafe-backend": "unsafe-backend",
  "storage-failed": "storage-failed",
  "key-folder-unusable": "key-folder-unusable",
  "telegram-folder-unusable": "telegram-folder-unusable",
  "runtime-unavailable": "intervals-runtime-unavailable",
} as const satisfies Readonly<
  Record<IntervalsCredentialMutationRefusalReason, OnboardingErrorCode | null>
>;

const SAVED_SIGN_IN_ERRORS: ReadonlySet<OnboardingErrorCode> = new Set([
  "intervals-saved-not-active",
  "intervals-runtime-unavailable",
]);

function signInGoesOn(runtimeState: CredentialRuntimeState | null): boolean {
  return runtimeState === "active" || runtimeState === "waiting";
}

function savedSignInError(current: IntervalsCredentialStatus): OnboardingErrorCode | null {
  if (current.state !== "configured") return "intervals-runtime-unavailable";
  if (signInGoesOn(current.runtimeState)) return null;
  return current.runtimeState === "failed"
    ? "intervals-saved-not-active"
    : "intervals-runtime-unavailable";
}

export function errorAfterStatusRead(
  error: OnboardingErrorCode | null,
  runtimeState: CredentialRuntimeState | null,
): OnboardingErrorCode | null {
  const outdated = error !== null && SAVED_SIGN_IN_ERRORS.has(error) && signInGoesOn(runtimeState);
  return outdated ? null : error;
}

export function surfaceAfterSignIn(
  before: IntervalsSignInSurface,
  result: IntervalsCredentialMutationResult,
): IntervalsSignInSurface {
  return {
    phase: "idle",
    athleteName: result.outcome === "applied" ? (result.athleteName ?? null) : before.athleteName,
  };
}

export function intervalsMutationError(
  result: IntervalsCredentialMutationResult,
): OnboardingErrorCode | null {
  switch (result.outcome) {
    case "applied":
    case "saved-not-active":
      return savedSignInError(result.current);
    case "refused":
      return INTERVALS_REFUSAL_ERRORS[result.reason];
    case "uncertain":
      return "intervals-storage-uncertain";
  }
}
