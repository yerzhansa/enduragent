import { FREE_COACH_PROVIDER } from "@enduragent/coach-contract";

export function isFreeCoachSlot(value: string): value is typeof FREE_COACH_PROVIDER {
  return value === FREE_COACH_PROVIDER;
}

export function freeCoachWriteRefusal(slot: typeof FREE_COACH_PROVIDER) {
  return { slot, status: "refused", reason: "invalid-input" } as const;
}

export function freeCoachDeleteRefusal(credential: typeof FREE_COACH_PROVIDER) {
  return { credential, status: "refused", reason: "invalid-input" } as const;
}

export const FREE_COACH_SELECTION_REFUSAL = { status: "refused", reason: "invalid-input" } as const;
