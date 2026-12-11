import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, InfoTooltip } from "@enduragent/ui";
import { ExternalLink } from "lucide-react";
import type { ReactElement } from "react";
import type { FreeModelOfferReason } from "../../onboarding/bridge";
import { coachSetup, setupSignInBlocked } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { CoachCardFrame } from "./coach-card-shell";
import { recheckOnReturn } from "./Notice";

const PROVIDER = { provider: "OpenRouter" } as const;

export const FREE_MODEL_COPY = {
  eyebrow: msg("chat.freeModel.eyebrow", PROVIDER),
  titles: {
    "never-paid": msg("chat.freeModel.titleNeverPaid", PROVIDER),
    "payment-required": msg("chat.freeModel.titleRanOut", PROVIDER),
  } satisfies Record<FreeModelOfferReason, Message>,
  body: msg("chat.freeModel.body", PROVIDER),
  use: msg("chat.freeModel.use"),
  infoTitle: msg("chat.freeModel.infoTitle", PROVIDER),
  info: msg("chat.freeModel.info", PROVIDER),
  inUse: msg("chat.freeModel.inUse", PROVIDER),
  blocked: msg("chat.freeModel.blocked", PROVIDER),
  blockedInfoTitle: msg("chat.freeModel.blockedInfoTitle", PROVIDER),
  blockedInfo: msg("chat.freeModel.blockedInfo", PROVIDER),
  openPrivacy: msg("chat.freeModel.openPrivacy"),
  addCredits: msg("chat.notice.addCredits"),
} as const;

export function FreeModelCard(): ReactElement | null {
  const { say } = usePhrasebook();
  const reason = useEnduragentStore((state) => coachSetup(state).freeOffer);
  const accepting = useEnduragentStore((state) => state.onboarding.openRouter.acceptingFree);
  const blocked = useEnduragentStore(setupSignInBlocked);
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const chatActions = useEnduragentStore((state) => state.chatActions);
  if (reason === null) return null;
  const title = say(FREE_MODEL_COPY.titles[reason]);
  return (
    <CoachCardFrame
      cardType="free-model"
      eyebrow={say(FREE_MODEL_COPY.eyebrow)}
      label={title}
      busy={accepting}
    >
      <div className="flex min-w-0 items-center gap-2" data-free-model-offer={reason}>
        <h3 className="m-0 text-base leading-6 font-semibold break-words">{title}</h3>
        <InfoTooltip label={say(FREE_MODEL_COPY.infoTitle)} title={say(FREE_MODEL_COPY.infoTitle)}>
          {say(FREE_MODEL_COPY.info)}
        </InfoTooltip>
      </div>
      <p className="m-0 text-sm leading-5 text-ink">{say(FREE_MODEL_COPY.body)}</p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          disabled={accepting || blocked || actions === null}
          onClick={() => actions?.openRouter.useFreeModel()}
        >
          {say(FREE_MODEL_COPY.use)}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actions === null}
          onClick={() => {
            actions?.openRouter.addCredits();
            if (chatActions !== null) recheckOnReturn(() => chatActions.recheckHeldAi());
          }}
        >
          {say(FREE_MODEL_COPY.addCredits)}
          <ExternalLink aria-hidden="true" />
        </Button>
      </div>
    </CoachCardFrame>
  );
}
