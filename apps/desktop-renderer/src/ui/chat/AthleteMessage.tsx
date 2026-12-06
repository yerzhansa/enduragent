import type { ReactElement } from "react";
import { isSlashCommandText } from "../../chat/commands";
import { MessageContent } from "@enduragent/ui";
import { highlightText, type SearchHighlight } from "./search-marks";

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
