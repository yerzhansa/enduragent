import { usePhrasebook } from "@enduragent/i18n/react";
import { InfoTooltip } from "@enduragent/ui";
import type { ReactElement } from "react";
import type { FreeModelOfferReason } from "../../onboarding/bridge";
import { setupSignInBlocked } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { CardShell } from "./cards/CardShell";

const OPENROUTER = "OpenRouter";

export function FreeModel(props: { readonly reason: FreeModelOfferReason }): ReactElement {
  const { say } = usePhrasebook();
  const accepting = useEnduragentStore((state) => state.onboarding.openRouter.acceptingFree);
  const blocked = useEnduragentStore(setupSignInBlocked);
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const values = { provider: OPENROUTER };
  return (
    <CardShell
      card="free-model-offer"
      eyebrow={say("coachChat.setup.free.eyebrow", values)}
      label={say(
        props.reason === "never-paid"
          ? "coachChat.setup.free.titleNeverPaid"
          : "coachChat.setup.free.titleRanOut",
        values,
      )}
      busy={accepting}
      actions={[
        {
          id: "use-free",
          label: say("coachChat.setup.free.use"),
          emphasis: "primary",
          disabled: accepting || blocked || actions === null,
          onClick: () => actions?.openRouter.useFreeModel(),
        },
        {
          id: "add-credits",
          label: say("coachChat.notice.addCredits"),
          disabled: actions === null,
          onClick: () => actions?.openRouter.addCredits(),
        },
      ]}
    >
      <div className="flex min-w-0 items-center gap-1" data-free-model-offer={props.reason}>
        <h3 className="m-0 text-base font-semibold wrap-anywhere">
          {say(
            props.reason === "never-paid"
              ? "coachChat.setup.free.titleNeverPaid"
              : "coachChat.setup.free.titleRanOut",
            values,
          )}
        </h3>
        <InfoTooltip
          label={say("coachChat.setup.free.infoTitle", values)}
          title={say("coachChat.setup.free.infoTitle", values)}
        >
          {say("coachChat.setup.free.info", values)}
        </InfoTooltip>
      </div>
      <p className="m-0 text-sm">{say("coachChat.setup.free.body", values)}</p>
    </CardShell>
  );
}
