import { Circle, CircleAlert, CircleCheck, CircleX } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { Tone } from "./card-state";

export const ICON = {
  warn: <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />,
  danger: <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />,
  ok: <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ok" />,
  plain: <Circle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-3" />,
} as const;

/** A sentence on the card with the icon of its tone. */
export function Line(props: { readonly tone: Tone; readonly children: ReactNode }): ReactElement {
  return (
    <p className="m-0 flex items-start gap-2 text-sm text-ink">
      {props.tone === "plain" ? null : ICON[props.tone]}
      <span className="min-w-0 wrap-anywhere">{props.children}</span>
    </p>
  );
}
