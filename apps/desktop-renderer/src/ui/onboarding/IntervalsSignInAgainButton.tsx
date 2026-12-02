import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ComponentProps, ReactElement } from "react";
import { setupSignInBlocked } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { TRAINING_SIGN_IN_AGAIN_LABEL } from "./copy";

export function IntervalsSignInAgainButton(props: {
  readonly className?: string;
  readonly variant?: ComponentProps<typeof Button>["variant"];
  readonly size?: ComponentProps<typeof Button>["size"];
}): ReactElement {
  const { say } = usePhrasebook();
  const setActiveView = useEnduragentStore((store) => store.setActiveView);
  const onboardingActions = useEnduragentStore((store) => store.onboardingActions);
  const setupBusy = useEnduragentStore(setupSignInBlocked);
  return (
    <Button
      type="button"
      className={props.className}
      variant={props.variant}
      size={props.size}
      disabled={setupBusy}
      data-intervals-sign-in-again=""
      onClick={() => {
        setActiveView("settings");
        onboardingActions?.connectTrainingData();
      }}
    >
      {say(TRAINING_SIGN_IN_AGAIN_LABEL)}
    </Button>
  );
}
