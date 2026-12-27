import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn } from "@enduragent/ui";
import { Check } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { useStore } from "zustand";
import type {
  FocusTarget,
  PlanCreation,
  PlanCreationScreen,
} from "../../../coach-chat/plan-creation";
import { followFocus } from "../../focus-landing";
import { useEnduragentStore } from "../../../state/store";
import { PILL_HEIGHT } from "../scroll";

export const ENDED_LINE = "plan-creation:ended";

export const PlanCreationContext = createContext<PlanCreation | null>(null);

export const ActivateOpenerContext = createContext<RefObject<HTMLElement | null> | null>(null);

export interface LogView {
  readonly jumpShown: boolean;
  readonly bringIntoView: (element: Element) => void;
}

export const LogViewContext = createContext<LogView | null>(null);

const FULLY_SHOWN = 0.99;

function fullyShown(node: Element, log: Element, covered: number): boolean {
  const { top, bottom, height } = node.getBoundingClientRect();
  const view = log.getBoundingClientRect();
  const shown = Math.min(bottom, view.bottom - covered) - Math.max(top, view.top);
  return height > 0 && shown / height >= FULLY_SHOWN;
}

export function useReportInView(
  element: RefObject<HTMLElement | null>,
  creationId: string,
  shown: string | null,
): () => void {
  const { reportButton } = usePlanCreation();
  const covered = useContext(LogViewContext)?.jumpShown === true ? PILL_HEIGHT : 0;
  const chatShown = useEnduragentStore((state) => state.activeView === "chat");
  useEffect(() => {
    const node = element.current;
    const log = node?.closest('[role="log"]') ?? null;
    if (
      node === null ||
      log === null ||
      shown === null ||
      !chatShown ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (log.clientHeight === 0) return;
        const inView = (entries.at(-1)?.intersectionRatio ?? 0) >= FULLY_SHOWN;
        reportButton(inView, { creationId, shown });
      },
      {
        root: log,
        rootMargin: `0px 0px -${covered}px 0px`,
        threshold: [0, FULLY_SHOWN, 1],
      },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [element, reportButton, creationId, shown, covered, chatShown]);
  const mounted = shown !== null;
  useEffect(() => (mounted ? () => reportButton(null, null) : undefined), [reportButton, mounted]);
  return () => {
    const node = element.current;
    const log = node?.closest('[role="log"]') ?? null;
    if (node === null || log === null || shown === null || log.clientHeight === 0) return;
    const left = log.scrollHeight - log.scrollTop - log.clientHeight;
    const faded = left > PILL_HEIGHT ? covered : 0;
    reportButton(fullyShown(node, log, faded), { creationId, shown });
  };
}

export function useBringActivate(button: RefObject<HTMLElement | null>): void {
  const bringIntoView = useContext(LogViewContext)?.bringIntoView;
  const chatShown = useEnduragentStore((state) => state.activeView === "chat");
  const focus = useScreen((screen) => screen.focus);
  const handled = useRef(focus);
  const waited = useRef(false);
  useEffect(() => {
    if (focus === handled.current) return;
    if (focus?.target === "activate" && !chatShown) {
      waited.current = true;
      return;
    }
    const late = waited.current;
    waited.current = false;
    handled.current = focus;
    if (focus?.target !== "activate") return;
    queueMicrotask(() => {
      if (button.current === null) return;
      bringIntoView?.(button.current);
      if (!late) {
        followFocus(button.current, null, { preventScroll: bringIntoView !== undefined });
      }
    });
  }, [button, focus, chatShown, bringIntoView]);
}

export function openerOnPage(opener: RefObject<HTMLElement | null> | null) {
  const button = opener?.current ?? null;
  return button?.isConnected === true && !button.matches(":disabled") ? button : null;
}

export function useFocusBackOnOpener(fallback: RefObject<HTMLElement | null>): void {
  const opener = useContext(ActivateOpenerContext);
  const focus = useScreen((screen) => screen.focus);
  useEffect(() => {
    if (focus?.target !== "activate-opener") return;
    queueMicrotask(() => followFocus(openerOnPage(opener) ?? fallback.current));
  }, [focus, opener, fallback]);
}

export function usePlanCreation(): PlanCreation {
  const flow = useContext(PlanCreationContext);
  if (flow === null) throw new Error("Plan creation parts render inside FlowCard");
  return flow;
}

export function useScreen<T>(pick: (screen: PlanCreationScreen) => T): T {
  return useStore(usePlanCreation().screen, pick);
}

export function useFocusOn<T extends HTMLElement>(target: FocusTarget): RefObject<T | null> {
  const element = useRef<T>(null);
  const focus = useScreen((screen) => screen.focus);
  useEffect(() => {
    if (focus?.target === target) queueMicrotask(() => followFocus(element.current));
  }, [focus, target]);
  return element;
}

export function StepHeader(props: {
  readonly number: number;
  readonly title: string;
  readonly prefix: string;
  readonly detail?: ReactNode;
  readonly badge?: ReactNode;
  readonly action?: ReactNode;
  readonly titleId: string;
}): ReactElement {
  const heading = useFocusOn<HTMLHeadingElement>("step");
  return (
    <div className="px-4 pt-4 pb-2" data-parity="step.header">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-full bg-brand text-xs leading-4 font-semibold text-brand-ink"
        >
          {props.number}
        </span>
        <h3
          ref={heading}
          id={props.titleId}
          tabIndex={-1}
          className="relative m-0 text-base leading-6 font-semibold outline-none"
        >
          <span className="sr-only">{props.prefix}</span>
          {props.title}
        </h3>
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

export function AnswerRow(props: {
  readonly label: string;
  readonly value: string;
  readonly action: string;
  readonly onChange: () => void;
  readonly disabled: boolean;
  readonly parity: string;
  readonly inDraft?: boolean;
}): ReactElement {
  const inDraft = props.inDraft === true;
  return (
    <div
      className={cn(
        "flex items-center gap-3 border-b border-line px-4",
        inDraft ? "py-2 last:border-b-0" : "py-2.5",
      )}
      data-parity={props.parity}
    >
      {inDraft ? null : (
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ok)_14%,var(--surface))] text-ok"
        >
          <Check className="size-3.5" />
        </span>
      )}
      <span
        className={cn(
          "shrink-0 text-ink-2",
          inDraft ? "w-16 text-xs leading-4" : "w-14 text-sm leading-5",
        )}
      >
        {props.label}
      </span>
      <span className="min-w-0 flex-1 text-sm leading-5 font-medium [overflow-wrap:anywhere]">
        {props.value}
      </span>
      <Button
        type="button"
        size="xs"
        variant={inDraft ? "ghost" : "outline"}
        className={inDraft ? "text-brand" : "border-line-2 bg-surface"}
        data-usage="plan-creation.answer.change"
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
  readonly children?: ReactNode;
  readonly parity?: string;
}): ReactElement {
  return (
    <div
      className="flex flex-wrap items-center gap-3 border-t border-line px-4 pt-3 pb-4"
      data-parity={props.parity ?? "step.footer"}
    >
      <span className="min-w-0 flex-1 text-xs leading-4 text-ink-2">{props.note}</span>
      <DiscardButton />
      {props.children}
    </div>
  );
}

function DiscardButton(): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const button = useFocusOn<HTMLButtonElement>("discard");
  const disabled = useScreen(
    (screen) => screen.saving || screen.confirm !== null || screen.limits?.reading === true,
  );
  return (
    <Button
      ref={button}
      type="button"
      variant="outline"
      className="border-line-2 bg-surface"
      aria-haspopup="dialog"
      data-opens-confirm="discard"
      data-usage="plan-creation.discard"
      disabled={disabled}
      onClick={flow.openDiscard}
    >
      {say("coachChat.planCreation.discard")}
    </Button>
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
  const error = useScreen((screen) => (screen.confirm === null ? screen.error : null));
  if (error === null) return null;
  return (
    <p role="alert" className="m-0 px-4 pb-3 text-xs leading-4 text-danger">
      {say(error)}
    </p>
  );
}
