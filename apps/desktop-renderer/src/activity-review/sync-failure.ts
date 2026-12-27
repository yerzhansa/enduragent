import type { EnduragentState } from "../state/store";
import { intervalsPastedKeyRetired } from "../state/sync-slice";

export function syncFailureShownAtMs(
  state: Pick<EnduragentState, "sync" | "onboarding">,
): number | null {
  return intervalsPastedKeyRetired(state) ? null : (state.sync.failedAtMs ?? null);
}
