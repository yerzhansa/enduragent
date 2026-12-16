import type { FreeCoachSignInOutcome, FreeCoachWindowEvent } from "@enduragent/coach-contract";

export type FreeCoachSignInAnswer =
  | { readonly status: FreeCoachSignInOutcome["status"] | "reopened" }
  | { readonly status: "refused"; readonly reason: "not-offered" | "busy" };

export type FreeCoachSignOutAnswer =
  | { readonly status: "signed-out" }
  | { readonly status: "refused"; readonly reason: "busy" | "not-finished" };

export type FreeCoachDeleteAnswer =
  | { readonly status: "erased" | "failed" | "canceled" }
  | { readonly status: "refused"; readonly reason: "busy" };

export interface FreeCoachBridge {
  freeCoachOffered(): Promise<boolean>;
  freeCoachSignIn(): Promise<FreeCoachSignInAnswer>;
  freeCoachCancel(): Promise<boolean>;
  readonly freeCoachReopen?: () => Promise<boolean>;
  freeCoachSignOut(): Promise<FreeCoachSignOutAnswer>;
  freeCoachDelete(): Promise<FreeCoachDeleteAnswer>;
  freeCoachReadCatalog(): Promise<boolean>;
}

export interface FreeCoachWindowAction {
  readonly kind: "free-coach";
  readonly event: FreeCoachWindowEvent;
}

export const FREE_COACH_FOCUS_ACTION: FreeCoachWindowAction = Object.freeze({
  kind: "free-coach",
  event: Object.freeze({ kind: "focus" }),
});

const missing = (): Promise<never> => Promise.reject(new TypeError("no Free Coach bridge"));

export function connectFreeCoachBridge(source: Partial<FreeCoachBridge>): FreeCoachBridge {
  return {
    freeCoachOffered: () => source.freeCoachOffered?.() ?? Promise.resolve(false),
    freeCoachSignIn: () => source.freeCoachSignIn?.() ?? missing(),
    freeCoachCancel: () => source.freeCoachCancel?.() ?? missing(),
    freeCoachReopen: () => source.freeCoachReopen?.() ?? missing(),
    freeCoachSignOut: () => source.freeCoachSignOut?.() ?? missing(),
    freeCoachDelete: () => source.freeCoachDelete?.() ?? missing(),
    freeCoachReadCatalog: () => source.freeCoachReadCatalog?.() ?? missing(),
  };
}
