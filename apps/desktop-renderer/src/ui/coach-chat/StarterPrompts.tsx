import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import type { CoachStarters } from "../../onboarding/coach-setup";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import type { RendererUsageEvent } from "../../usage-events/types";
import { messageBox } from "./message-box";
import { landFocus } from "../focus-landing";

type StarterId = Extract<
  RendererUsageEvent,
  { readonly name: "starter_prompt_used" }
>["properties"]["starter"];

const STARTERS: Readonly<Record<CoachStarters, readonly (readonly [StarterId, Message])[]>> = {
  "with-rides": [
    ["review-latest-ride", msg("coachChat.starters.reviewLatestRide")],
    ["build-plan", msg("coachChat.starters.buildPlan")],
    ["form-this-week", msg("coachChat.starters.formThisWeek")],
  ],
  "without-rides": [
    ["build-plan", msg("coachChat.starters.buildPlan")],
    ["ride-today", msg("coachChat.starters.rideToday")],
    ["find-ftp", msg("coachChat.starters.findFtp")],
  ],
};

export function StarterPrompts(): ReactElement | null {
  const { say } = usePhrasebook();
  const starters = useEnduragentStore((state) => coachSetup(state).starters);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  if (starters === null) return null;
  const sendWhileStillOffered = (id: StarterId, text: string): void => {
    if (coachSetup(useEnduragentStore.getState()).starters === null) return;
    const box = messageBox();
    if (actions?.send(text, []) !== true) return;
    recordUsage({ name: "starter_prompt_used", properties: { starter: id } });
    landFocus(box);
  };
  return (
    <div className="grid gap-2" data-starter-prompts={starters}>
      <p className="m-0 text-xs text-ink-2">{say("coachChat.starters.label")}</p>
      <div className="flex flex-wrap gap-2">
        {STARTERS[starters].map(([id, starter]) => (
          <Button
            key={starter.key}
            variant="outline"
            data-usage="chat.starter-prompt"
            onClick={() => sendWhileStillOffered(id, say(starter))}
          >
            {say(starter)}
          </Button>
        ))}
      </div>
    </div>
  );
}
