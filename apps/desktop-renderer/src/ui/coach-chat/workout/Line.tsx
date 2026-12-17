import { Check, CircleAlert, CircleX } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { Tone } from "./card-state";

export const ICON = {
  warn: <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />,
  danger: <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />,
  ok: <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ok" />,
  neutral: <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-2" />,
  plain: null,
} as const;

export function Line(props: {
  readonly tone: Tone;
  readonly outcome?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const outcome = props.outcome === true;
  return (
    <p
      data-tone={props.tone}
      data-outcome={outcome ? "" : undefined}
      tabIndex={outcome ? -1 : undefined}
      className="m-0 flex items-start gap-2 text-sm text-ink focus:outline-none"
    >
      {ICON[props.tone]}
      <span className="min-w-0 wrap-anywhere">{props.children}</span>
    </p>
  );
}
