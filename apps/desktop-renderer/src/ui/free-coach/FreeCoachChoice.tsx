import type { Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, InfoTooltip } from "@enduragent/ui";
import { ExternalLink } from "lucide-react";
import { useEffect, type ReactElement, type Ref } from "react";
import {
  freeCoachStarterCredits,
  freeCoachView,
  googleEntry,
  type FreeCoachWindowView,
} from "../../free-coach/view";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import { FREE_COACH_COPY, freeCoachCountCopy } from "./copy";
import { followFocus } from "../focus-landing";

export function freeCoachChoiceSubtitle(
  view: Pick<FreeCoachWindowView, "catalog" | "state">,
): Message {
  if (view.catalog?.freeGrants === "paused" || view.state === "paused") {
    return FREE_COACH_COPY.pausedSubtitle;
  }
  return freeCoachCountCopy("laneHint", freeCoachStarterCredits(view));
}

export function focusFirstOwnLane(from: Element | null): void {
  followFocus(
    from
      ?.closest('[data-setup-panel="ai-picker"]')
      ?.querySelector<HTMLInputElement>('[data-coach-ai-option] input[type="radio"]') ?? null,
  );
}

export function OwnAiHeading(): ReactElement {
  const { say } = usePhrasebook();
  return (
    <p data-own-ai-heading="" className="m-0 mt-1 text-xs font-medium text-ink-2">
      {say(FREE_COACH_COPY.ownAi)}
    </p>
  );
}

export function freeCoachChosen(from: "setup-card" | "settings"): void {
  recordUsage({ name: "ai_lane_chosen", properties: { lane: "free-coach", from } });
}

function useCatalogRead(offered: boolean): void {
  const actions = useEnduragentStore((state) => state.freeCoachActions);
  useEffect(() => {
    if (offered) actions?.readCatalog();
  }, [actions, offered]);
}

export function FreeCoachChoice(props: {
  readonly lead: boolean;
  readonly disabled: boolean;
  readonly buttonRef?: Ref<HTMLButtonElement>;
}): ReactElement {
  const { say } = usePhrasebook();
  const view = useEnduragentStore(freeCoachView);
  const actions = useEnduragentStore((state) => state.freeCoachActions);
  useCatalogRead(view.offered);
  return (
    <div data-free-coach-choice="" className="flex min-w-0 flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          ref={props.buttonRef}
          type="button"
          size="sm"
          variant={props.lead ? "default" : "outline"}
          data-lane="enduragent-free"
          data-usage="free-coach.sign-in.start"
          disabled={props.disabled || actions === null || googleEntry(view) === "disabled"}
          onClick={() => {
            freeCoachChosen("setup-card");
            actions?.signIn();
          }}
        >
          {say(FREE_COACH_COPY.continueWithGoogle)}
          <ExternalLink aria-hidden="true" />
        </Button>
        <InfoTooltip label={say(FREE_COACH_COPY.freeCoachInfoLabel)}>
          {say(FREE_COACH_COPY.freeCoachInfo)}
        </InfoTooltip>
      </div>
      {props.lead ? (
        <span className="text-xs text-ink-2">{say(freeCoachChoiceSubtitle(view))}</span>
      ) : null}
    </div>
  );
}
