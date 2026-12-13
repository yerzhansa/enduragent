import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";

const STARTERS: readonly Message[] = [
  msg("coachChat.starters.reviewLatestRide"),
  msg("coachChat.starters.buildPlan"),
  msg("coachChat.starters.formThisWeek"),
];

export function StarterPrompts(): ReactElement | null {
  const { say } = usePhrasebook();
  const shown = useEnduragentStore((state) => coachSetup(state).starters !== null);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  if (!shown) return null;
  return (
    <div className="grid gap-2">
      <p className="m-0 text-xs text-ink-2">{say("coachChat.starters.label")}</p>
      <div className="flex flex-wrap gap-2">
        {STARTERS.map((starter) => (
          <Button
            key={starter.key}
            variant="outline"
            onClick={() => actions?.send(say(starter), [])}
          >
            {say(starter)}
          </Button>
        ))}
      </div>
    </div>
  );
}
