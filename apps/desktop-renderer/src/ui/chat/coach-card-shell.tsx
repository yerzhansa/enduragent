import { Card } from "@enduragent/ui";
import type { ReactElement, ReactNode, Ref } from "react";
import { localTodayDateKey } from "../../calendar/dates";
import type { CoachCardView } from "../../chat/coach-cards";
import { dateKeyOfLocalDay } from "../../chat/timeline-dividers";
import { ActionRow, FactsRow, type CardAction, type FactItem } from "../kit-next/card-rows";
import { ReceiptRow, type ReceiptTone } from "../kit-next/timeline";

export function CoachCardFrame(props: {
  readonly cardType: string;
  readonly eyebrow: string;
  readonly title?: string;
  readonly label?: string;
  readonly titleId?: string;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly pendingNavigationKey?: string;
  readonly busy?: boolean;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <Card
      role="region"
      aria-label={props.label ?? props.title}
      aria-busy={props.busy === true ? "true" : undefined}
      data-coach-card={props.cardType}
      data-pending-navigation-card={props.pendingNavigationKey}
      className="min-w-0 gap-2.5 border-line-2 p-5"
    >
      <p className="m-0 text-xs font-semibold tracking-wide text-ink-2 uppercase">
        {props.eyebrow}
      </p>
      {props.title === undefined ? null : (
        <h3
          ref={props.headingRef}
          id={props.titleId}
          tabIndex={props.headingRef === undefined ? undefined : -1}
          data-pending-navigation-heading={props.pendingNavigationKey}
          className="m-0 text-base leading-6 font-semibold break-words"
        >
          {props.title}
        </h3>
      )}
      {props.children}
    </Card>
  );
}

export function CoachCardShell(props: {
  readonly cardType: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly facts?: readonly FactItem[];
  readonly body?: ReactNode;
  readonly bodyClamped?: boolean;
  readonly actions: readonly CardAction[];
  readonly actionsDescribedBy?: string;
  readonly error?: string | null;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly pendingNavigationKey?: string;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <CoachCardFrame
      cardType={props.cardType}
      eyebrow={props.eyebrow}
      title={props.title}
      {...(props.headingRef === undefined ? {} : { headingRef: props.headingRef })}
      {...(props.pendingNavigationKey === undefined
        ? {}
        : { pendingNavigationKey: props.pendingNavigationKey })}
    >
      {props.facts === undefined ? null : <FactsRow facts={props.facts} />}
      {props.children}
      {props.body === undefined ? null : (
        <p
          className={`m-0 text-sm leading-5 whitespace-pre-line text-ink ${props.bodyClamped === true ? "line-clamp-4" : ""}`}
        >
          {props.body}
        </p>
      )}
      <ActionRow
        actions={props.actions}
        data-pending-navigation-source={props.pendingNavigationKey}
        {...(props.actionsDescribedBy === undefined
          ? {}
          : { role: "group", "aria-describedby": props.actionsDescribedBy })}
      />
      {props.error ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {props.error}
        </p>
      ) : null}
    </CoachCardFrame>
  );
}

export function CardReceipt(props: {
  readonly answeredNow: boolean;
  readonly children: ReactNode;
  readonly cardType: string;
  readonly tone?: ReceiptTone;
}): ReactElement {
  return (
    <ReceiptRow
      data-coach-card-receipt={props.cardType}
      {...(props.tone === undefined ? {} : { tone: props.tone })}
      {...(props.answeredNow ? { role: "status" } : {})}
    >
      {props.children}
    </ReceiptRow>
  );
}

export function dayEnded(view: CoachCardView): boolean {
  const posted = dateKeyOfLocalDay(view.localDay);
  return posted !== null && posted < localTodayDateKey();
}
