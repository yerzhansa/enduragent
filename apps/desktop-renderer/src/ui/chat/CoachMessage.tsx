import { useLayoutEffect, useRef, type ReactElement } from "react";
import { renderCoachMarkdown } from "../../chat/markdown";
import { MessageContent } from "@enduragent/ui";
import type { WireMessage } from "../../chat/message-state";
import { markSearchMatches, type SearchHighlight } from "./search-marks";
import { useWireMessageText } from "./use-wire-message-text";

export function CoachMessage(props: {
  readonly text: string;
  readonly message?: WireMessage;
  readonly highlight?: SearchHighlight | null;
}): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const text = useWireMessageText(props.text, props.message);
  const highlight = props.highlight ?? null;

  useLayoutEffect(() => {
    const node = host.current;
    if (node === null) return;
    renderCoachMarkdown(node, text);
    markSearchMatches(node, highlight);
  }, [text, highlight]);

  return <MessageContent ref={host} />;
}
