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
import { FREE_COACH_COPY, freeCoachCountCopy } from "./copy";

export function freeCoachChoiceSubtitle(
  view: Pick<FreeCoachWindowView, "catalog" | "state">,
): Message {
  if (view.catalog?.freeGrants === "paused" || view.state === "paused") {
    return FREE_COACH_COPY.pausedSubtitle;
  }
  return freeCoachCountCopy("laneHint", freeCoachStarterCredits(view));
}

export function focusFirstOwnLane(from: Element | null): void {
  from
    ?.closest('[data-setup-panel="ai-picker"]')
    ?.querySelector<HTMLInputElement>('[data-coach-ai-option] input[type="radio"]')
    ?.focus();
}

export function OwnAiHeading(): ReactElement {
  const { say } = usePhrasebook();
  return (
    <p data-own-ai-heading="" className="m-0 mt-1 text-xs font-medium text-ink-2">
      {say(FREE_COACH_COPY.ownAi)}
    </p>
  );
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
  const infoLabel = say(FREE_COACH_COPY.freeCoachInfoLabel);
  return (
    <div data-free-coach-choice="" className="flex min-w-0 flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          ref={props.buttonRef}
          type="button"
          size="sm"
          variant={props.lead ? "default" : "outline"}
          data-lane="enduragent-free"
          disabled={props.disabled || actions === null || googleEntry(view) === "disabled"}
          onClick={() => actions?.signIn()}
        >
          {say(FREE_COACH_COPY.continueWithGoogle)}
          <ExternalLink aria-hidden="true" />
        </Button>
        <InfoTooltip label={infoLabel} title={infoLabel}>
          {say(FREE_COACH_COPY.freeCoachInfo)}
        </InfoTooltip>
      </div>
      {props.lead ? (
        <span className="text-xs text-ink-2">{say(freeCoachChoiceSubtitle(view))}</span>
      ) : null}
    </div>
  );
}
