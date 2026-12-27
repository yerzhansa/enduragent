import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { useEnduragentStore } from "../../state/store";
import { SetupSubPanel } from "../onboarding/SetupRow";
import { FREE_COACH_COPY } from "./copy";
import { landFocus } from "../focus-landing";

const ROW_BUY_CREDITS = '[data-provider="enduragent-free"] [data-free-coach-actions] button';

export function BuyCreditsMessage(props: {
  readonly placement: BuyCreditsPlacement;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const shown = useEnduragentStore((state) => state.freeCoachFlows.buyCredits === props.placement);
  const actions = useEnduragentStore((state) => state.freeCoachActions);
  if (!shown) return null;
  const size = props.placement === "settings" ? "sm" : "xs";
  const buttons = (
    <>
      <Button
        type="button"
        variant="outline"
        size={size}
        data-usage="free-coach.choose-another-ai"
        disabled={actions === null}
        onClick={() => actions?.chooseAnotherAi()}
      >
        {say(FREE_COACH_COPY.chooseAnotherAi)}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size={size}
        data-usage="free-coach.buy-credits.dismiss"
        disabled={actions === null}
        onClick={() => {
          actions?.dismissBuyCredits();
          if (props.placement === "settings") {
            const row = document.querySelector<HTMLButtonElement>(ROW_BUY_CREDITS);
            landFocus(row);
          }
        }}
      >
        {say(FREE_COACH_COPY.dismiss)}
      </Button>
    </>
  );
  if (props.placement === "settings") {
    return (
      <SetupSubPanel name="buy-credits">
        <div className="flex min-w-0 flex-wrap items-center gap-x-7 gap-y-3">
          <div className="min-w-52 flex-1 text-xs leading-normal text-ink-2">
            <p role="status" className="m-0 flex items-center gap-1">
              <span className="min-w-0">{say(FREE_COACH_COPY.buyCreditsMessage)}</span>
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{buttons}</div>
        </div>
      </SetupSubPanel>
    );
  }
  return (
    <div
      role="status"
      data-chat-notice="buy-credits"
      className="mb-2 flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface-2 p-row text-xs leading-4 text-ink-2"
    >
      <span className="flex min-w-0 flex-[1_1_280px] items-center gap-inset">
        <span className="min-w-0 wrap-anywhere">{say(FREE_COACH_COPY.buyCreditsMessage)}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">{buttons}</span>
    </div>
  );
}
