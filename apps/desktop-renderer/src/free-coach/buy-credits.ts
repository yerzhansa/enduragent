import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import type { UsageEventRecorder } from "../usage-events/types";

export function createBuyCreditsRecorder(deps: {
  readonly sharing: () => boolean;
  readonly recorder: UsageEventRecorder;
}): (placement: BuyCreditsPlacement) => void {
  return (placement) => {
    if (!deps.sharing()) return;
    deps.recorder.record({ name: "buy_credits_clicked", properties: { placement } });
  };
}
