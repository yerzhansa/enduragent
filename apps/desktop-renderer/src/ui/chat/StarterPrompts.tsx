import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useState, type ReactElement } from "react";
import type { CoachStarters } from "../../onboarding/coach-setup";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";

const STARTERS: Readonly<Record<CoachStarters, readonly Message[]>> = {
  "with-rides": [
    msg("chat.starters.reviewLatestRide"),
    msg("chat.starters.buildPlan"),
    msg("chat.starters.formThisWeek"),
  ],
  "without-rides": [
    msg("chat.starters.buildPlan"),
    msg("chat.starters.rideToday"),
    msg("chat.starters.findFtp"),
  ],
};

export function StarterPrompts(): ReactElement | null {
  const { say } = usePhrasebook();
  const starters = useEnduragentStore((state) => coachSetup(state).starters);
  const actions = useEnduragentStore((state) => state.chatActions);
  const sendDisabled = useEnduragentStore((state) => state.chat.sendDisabled);
  const [sending, setSending] = useState(false);
  if (starters === null) return null;
  const send = (text: string): void => {
    if (actions === null || sending) return;
    setSending(true);
    void actions
      .submit(text)
      .catch(() => false)
      .finally(() => setSending(false));
  };
  return (
    <div className="grid gap-2" data-starter-prompts={starters}>
      <p className="m-0 text-xs text-ink-2">{say("chat.starters.label")}</p>
      <div className="flex flex-wrap gap-2">
        {STARTERS[starters].map((message) => {
          const text = say(message);
          return (
            <Button
              key={text}
              type="button"
              variant="outline"
              disabled={sending || sendDisabled || actions === null}
              onClick={() => send(text)}
            >
              {text}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
