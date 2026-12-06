import { Check } from "lucide-react";
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { Button } from "@enduragent/ui";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useEnduragentStore } from "../../../state/store";
import { chatFeedbackMessage } from "../copy";

export function StepHeader(props: {
  readonly number: number;
  readonly title: string;
  readonly prefix: string;
  readonly detail?: ReactNode;
  readonly badge?: ReactNode;
  readonly action?: ReactNode;
  readonly titleId: string;
}): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const focusRequest = useEnduragentStore((state) => state.chat.planCreationFocusRequest);
  useEffect(() => {
    if (focusRequest?.target === "step") queueMicrotask(() => heading.current?.focus());
  }, [focusRequest?.revision, focusRequest?.target]);
  return (
    <div className="px-4 pt-4 pb-2" data-parity="step.header">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-full bg-brand text-xs leading-4 font-semibold text-brand-ink"
        >
          {props.number}
        </span>
        <h2
          ref={heading}
          id={props.titleId}
          tabIndex={-1}
          className="m-0 text-base leading-6 font-semibold outline-none"
        >
          <span className="sr-only">{props.prefix}</span>
          {props.title}
        </h2>
        {props.badge === undefined ? null : (
          <span className="h-5 rounded-full bg-sunk px-2 text-xs leading-5 text-ink-2">
            {props.badge}
          </span>
        )}
        <span className="flex-1" />
        {props.action}
      </div>
      {props.detail === undefined ? null : (
        <p className="mt-0.5 mb-0 ml-9 text-xs leading-4 text-ink-2" data-parity="step.detail">
          {props.detail}
        </p>
      )}
    </div>
  );
}

export function AnsweredRow(props: {
  readonly label: string;
  readonly value: string;
  readonly action: string;
  readonly onChange: () => void;
  readonly disabled: boolean;
  readonly parity: string;
}): ReactElement {
  return (
    <div
      className="flex items-center gap-3 border-b border-line px-4 py-2.5"
      data-parity={props.parity}
    >
      <span
        aria-hidden="true"
        className="grid size-6 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ok)_14%,var(--surface))] text-ok"
      >
        <Check className="size-3.5" />
      </span>
      <span className="w-14 shrink-0 text-sm leading-5 text-ink-2">{props.label}</span>
      <span className="min-w-0 flex-1 text-sm leading-5 font-medium [overflow-wrap:anywhere]">
        {props.value}
      </span>
      <Button
        type="button"
        size="xs"
        variant="outline"
        className="border-line-2 bg-surface"
        disabled={props.disabled}
        onClick={props.onChange}
      >
        {props.action}
      </Button>
    </div>
  );
}

export function StepFooter(props: {
  readonly note?: ReactNode;
  readonly children: ReactNode;
  readonly parity?: string;
}): ReactElement {
  return (
    <div
      className="flex items-center gap-3 border-t border-line px-4 pt-3 pb-4"
      data-parity={props.parity ?? "step.footer"}
    >
      <span className="min-w-0 flex-1 text-xs leading-4 text-ink-2">{props.note}</span>
      {props.children}
    </div>
  );
}

export function SectionLabel(props: { readonly children: ReactNode }): ReactElement {
  return (
    <span className="text-xs leading-4 font-semibold tracking-wide text-ink-2 uppercase">
      {props.children}
    </span>
  );
}

export function PlanCreationError(): ReactElement | null {
  const { say } = usePhrasebook();
  const error = useEnduragentStore((state) => state.chat.planCreationError);
  const confirmation = useEnduragentStore(
    (state) =>
      state.chat.planCreationActivateConfirmationOpen ||
      state.chat.planCreationDiscardConfirmationOpen,
  );
  if (error === null || confirmation) return null;
  const message = chatFeedbackMessage(error);
  return (
    <p role="alert" className="m-0 px-4 pb-3 text-xs leading-4 text-danger">
      {message === null ? error : say(message)}
    </p>
  );
}
