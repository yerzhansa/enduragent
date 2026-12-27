import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import type { CoachStarters } from "../../onboarding/coach-setup";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { messageBox } from "./message-box";
import { landFocus } from "../focus-landing";

const STARTERS: Readonly<Record<CoachStarters, readonly Message[]>> = {
  "with-rides": [
    msg("coachChat.starters.reviewLatestRide"),
    msg("coachChat.starters.buildPlan"),
    msg("coachChat.starters.formThisWeek"),
  ],
  "without-rides": [
    msg("coachChat.starters.buildPlan"),
    msg("coachChat.starters.rideToday"),
    msg("coachChat.starters.findFtp"),
  ],
};

export function StarterPrompts(): ReactElement | null {
  const { say } = usePhrasebook();
  const starters = useEnduragentStore((state) => coachSetup(state).starters);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  if (starters === null) return null;
  const sendWhileStillOffered = (text: string): void => {
    if (coachSetup(useEnduragentStore.getState()).starters === null) return;
    const box = messageBox();
    if (actions?.send(text, []) === true) landFocus(box);
  };
  return (
    <div className="grid gap-2" data-starter-prompts={starters}>
      <p className="m-0 text-xs text-ink-2">{say("coachChat.starters.label")}</p>
      <div className="flex flex-wrap gap-2">
        {STARTERS[starters].map((starter) => (
          <Button
            key={starter.key}
            variant="outline"
            data-usage="chat.starter-prompt"
            onClick={() => sendWhileStillOffered(say(starter))}
          >
            {say(starter)}
          </Button>
        ))}
      </div>
    </div>
  );
}
