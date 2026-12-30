import { Card } from "@enduragent/ui";
import { useRef, type ComponentProps, type ReactElement, type ReactNode, type Ref } from "react";
import { ActionRow, FactsRow, type CardAction, type FactItem } from "../../kit-next/card-rows";
import { ReceiptRow, type ReceiptTone } from "../../kit-next/timeline";
import { lineFocusProps, useHandOffOnClose, useHoldOnClose, useOwedFocus } from "../line-focus";

export function CardShell(props: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly card: string;
  readonly eyebrow: string;
  readonly title?: string;
  readonly titleId?: string;
  readonly titleRef?: Ref<HTMLHeadingElement>;
  readonly label?: string;
  readonly corner?: ReactNode;
  readonly facts?: readonly FactItem[];
  readonly children?: ReactNode;
  readonly actions?: readonly CardAction[];
  readonly error?: string | null;
  readonly busy?: boolean;
}): ReactElement {
  const { title, facts, actions, error } = props;
  return (
    <Card
      ref={props.ref}
      role="region"
      aria-label={props.label ?? title}
      aria-busy={props.busy === true ? "true" : undefined}
      data-coach-card={props.card}
      className="min-w-0 gap-2.5 border-line-2 p-5"
    >
      <div className="flex min-h-4 items-center justify-between gap-2">
        <p className="m-0 min-w-0 text-xs font-semibold tracking-wide wrap-anywhere text-ink-2 uppercase">
          {props.eyebrow}
        </p>
        {props.corner}
      </div>
      {title === undefined ? null : (
        <h3
          id={props.titleId}
          ref={props.titleRef}
          tabIndex={-1}
          className="m-0 rounded-chip text-base leading-6 font-semibold wrap-anywhere text-ink outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {title}
        </h3>
      )}
      {facts === undefined ? null : <FactsRow facts={facts} />}
      {props.children}
      {actions === undefined ? null : <ActionRow actions={actions} />}
      {error == null ? null : (
        <p
          role="alert"
          tabIndex={-1}
          data-outcome=""
          className="m-0 text-xs leading-4 wrap-anywhere text-danger focus:outline-none"
        >
          {error}
        </p>
      )}
    </Card>
  );
}

export function CardText({ children }: { readonly children: ReactNode }): ReactElement {
  return <p className="m-0 text-sm leading-5 whitespace-pre-line wrap-anywhere">{children}</p>;
}

export function CardLine(props: {
  readonly card: string;
  readonly tone?: ReceiptTone;
  readonly action?: ReactNode;
  readonly line?: ComponentProps<"p"> & Readonly<Record<`data-${string}`, string>>;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div data-coach-card-line={props.card} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <ReceiptRow {...props.line} tone={props.tone ?? "neutral"}>
        {props.children}
      </ReceiptRow>
      {props.action}
    </div>
  );
}

export function HandOffCard(
  props: ComponentProps<typeof CardShell> & { readonly lineKey: string },
): ReactElement {
  const { lineKey, ...shell } = props;
  const card = useRef<HTMLDivElement>(null);
  useHandOffOnClose(lineKey, card);
  return <CardShell {...shell} ref={card} />;
}

export function OwedCardLine(
  props: Omit<ComponentProps<typeof CardLine>, "line" | "action"> & { readonly lineKey: string },
): ReactElement {
  const { lineKey, ...line } = props;
  const owner = useRef<HTMLParagraphElement>(null);
  useOwedFocus(lineKey);
  useHoldOnClose(owner);
  return <CardLine {...line} line={{ ...lineFocusProps(lineKey), ref: owner }} />;
}
