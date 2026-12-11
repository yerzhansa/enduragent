import { msg } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Clock } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { isSlashCommandText } from "../../chat/commands";
import { MessageContent } from "@enduragent/ui";
import { highlightText, type SearchHighlight } from "./search-marks";

export const ATHLETE_CAPTION_COPY = {
  waiting: msg("chat.aiNeeded.waiting"),
  held: msg("chat.aiNeeded.held"),
  choice: msg("chat.aiNeeded.choice"),
  sent: msg("chat.aiNeeded.sent"),
} as const;

export function AthleteMessage(props: {
  readonly text: string;
  readonly highlight?: SearchHighlight | null;
}): ReactElement {
  return (
    <MessageContent command={isSlashCommandText(props.text)}>
      {highlightText(props.text, props.highlight ?? null)}
    </MessageContent>
  );
}

export function CaptionedAthleteMessage(props: {
  readonly caption: keyof typeof ATHLETE_CAPTION_COPY;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const { say } = usePhrasebook();
  const waiting = props.caption !== "sent";
  return (
    <div className="grid justify-items-end gap-1" data-athlete-caption={props.caption}>
      {props.children}
      <div className="flex min-h-4 max-w-full flex-wrap items-center justify-end gap-x-2 gap-y-1">
        <p
          className="m-0 flex items-center gap-1 text-xs leading-4 text-ink-2"
          {...(waiting ? { role: "status" } : {})}
        >
          {waiting ? <Clock className="size-3 shrink-0" aria-hidden="true" /> : null}
          {say(ATHLETE_CAPTION_COPY[props.caption])}
        </p>
        {props.action}
      </div>
    </div>
  );
}
