import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn, InfoTooltip } from "@enduragent/ui";
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { freeCoachView, googleEntry, type FreeCoachWindowView } from "../../free-coach/view";
import { laneForProvider } from "../../onboarding/lanes";
import { useEnduragentStore } from "../../state/store";
import { OPENROUTER_COPY, setupLaneMessage } from "../onboarding/copy";
import { SetupSubPanel } from "../onboarding/SetupRow";
import { FREE_COACH_COPY, freeCoachNoCreditsKept } from "./copy";
import { focusFirstOwnLane } from "./FreeCoachChoice";
import { GoogleWaitStatus } from "./GoogleWaitStatus";
import { moveFocus } from "../focus-landing";

export type SignInStatusPlacement = "settings" | "reply" | "picker";

export type FreeCoachSignInResult =
  | { readonly kind: "waiting" | "failed" | "paused" | "no-credits" }
  | { readonly kind: "not-finished"; readonly reason: Message | null };

const WAITING = { kind: "waiting" } as const;

const REASONS = {
  "not-finished": null,
  "rate-limited": FREE_COACH_COPY.tooManySignIns,
  unavailable: FREE_COACH_COPY.cantBeReached,
} as const;

export function freeCoachSignInResult(
  view: Pick<FreeCoachWindowView, "signIn" | "flows" | "lastFailure" | "state">,
): FreeCoachSignInResult | null {
  if (view.signIn !== null || view.flows.running === "sign-in") return WAITING;
  const answer = view.flows.signIn;
  if (answer === null) return null;
  const failure = view.lastFailure;
  if (failure?.kind === "no-credits") return { kind: "no-credits" };
  if (failure?.kind === "sign-in") {
    return failure.reason === "failed"
      ? { kind: "failed" }
      : { kind: "not-finished", reason: REASONS[failure.reason] };
  }
  return view.state === "paused" && answer.status === "paused" ? { kind: "paused" } : null;
}

export function dismissFreeCoachSignInResult(): void {
  const { freeCoachFlows, setFreeCoachFlows } = useEnduragentStore.getState();
  if (freeCoachFlows.signIn !== null) setFreeCoachFlows({ ...freeCoachFlows, signIn: null });
}

const STARTED_FROM = '[data-setup-trigger="ai"], [data-lane="enduragent-free"]';

function useFocusOnShow(kind: string | null) {
  const target = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    const started = active?.matches(STARTED_FROM) === true ? active : null;
    if (kind !== null)
      moveFocus(target.current, { leaving: started instanceof HTMLElement ? started : null });
  }, [kind]);
  return target;
}

const BUY_PLACEMENT: Readonly<Record<SignInStatusPlacement, BuyCreditsPlacement>> = {
  settings: "settings",
  reply: "exhausted_card",
  picker: "exhausted_card",
};

function usePausedPickerFocus(paused: boolean) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paused) focusFirstOwnLane(host.current);
  }, [paused]);
  return host;
}

function useWaitFocus(waiting: boolean) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!waiting) return;
    const moveOffTrigger = (): void => {
      const active = document.activeElement;
      const started =
        active?.matches(STARTED_FROM) === true
          ? active
          : (active?.closest<HTMLElement>('[data-setup-menu="ai"]') ?? null);
      moveFocus(host.current?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? null, {
        leaving: started instanceof HTMLElement ? started : null,
      });
    };
    const frame = requestAnimationFrame(moveOffTrigger);
    document.addEventListener("focusin", moveOffTrigger);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", moveOffTrigger);
    };
  }, [waiting]);
  return host;
}

function activeLaneName(provider: string | null, say: (message: Message) => string): string {
  const lane = laneForProvider(provider);
  if (lane === null) return "";
  const name = setupLaneMessage(lane);
  return typeof name === "string" ? name : say(name);
}

export function SignInStatus(props: {
  readonly placement: SignInStatusPlacement;
  readonly activeProvider: string | null;
  readonly returnFocus?: () => void;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const view = useEnduragentStore(freeCoachView);
  const actions = useEnduragentStore((state) => state.freeCoachActions);
  const result = freeCoachSignInResult(view);
  const buyPlacement = BUY_PLACEMENT[props.placement];
  const buying = result?.kind === "no-credits" && view.flows.buyCredits === buyPlacement;
  const { placement } = props;
  const picker = placement === "picker";
  const host = usePausedPickerFocus(picker && result?.kind === "paused");
  const waitHost = useWaitFocus((placement === "settings" || picker) && result?.kind === "waiting");
  const focusTarget = useFocusOnShow(
    picker && result?.kind === "paused" ? null : buying ? "buying" : (result?.kind ?? null),
  );
  if (result === null) return null;
  const size = picker ? "xs" : "sm";
  const off = actions === null;
  const signInOff = off || googleEntry(view) === "disabled";
  const close = (): void => {
    props.returnFocus?.();
    dismissFreeCoachSignInResult();
  };

  if (result.kind === "waiting") {
    return picker ? (
      <div ref={waitHost}>
        <GoogleWaitStatus placement="reply" />
      </div>
    ) : placement === "settings" ? (
      <SetupSubPanel name="free-coach">
        <div ref={waitHost}>
          <GoogleWaitStatus placement="settings" line={FREE_COACH_COPY.googleWaitHint} />
        </div>
      </SetupSubPanel>
    ) : null;
  }

  const chooseAnotherAi = (): void => {
    actions?.dismissBuyCredits();
    if (picker) {
      focusFirstOwnLane(host.current);
      return;
    }
    dismissFreeCoachSignInResult();
    actions?.chooseAnotherAi();
  };
  const button = (
    label: Message,
    variant: "default" | "outline" | "ghost",
    onClick: () => void,
    focus = false,
    disabled = off,
  ): ReactElement => (
    <Button
      key={label.key}
      ref={focus ? focusTarget : undefined}
      type="button"
      variant={variant}
      size={size}
      disabled={disabled}
      onClick={onClick}
    >
      {say(label)}
    </Button>
  );
  const pausedInfo = (
    <InfoTooltip label={say(FREE_COACH_COPY.pausedInfoLabel)}>
      {say(FREE_COACH_COPY.pausedInfo)}
    </InfoTooltip>
  );

  let lines: ReactNode;
  let buttons: readonly ReactElement[];
  if (buying) {
    lines = <Line text={say(FREE_COACH_COPY.buyCreditsMessage)} />;
    buttons = [
      button(FREE_COACH_COPY.chooseAnotherAi, "outline", chooseAnotherAi, true),
      button(FREE_COACH_COPY.dismiss, "ghost", () => actions?.dismissBuyCredits()),
    ];
  } else if (result.kind === "no-credits") {
    const kept = activeLaneName(props.activeProvider, say);
    lines = <Line text={say(freeCoachNoCreditsKept(kept))} />;
    buttons = [
      button(FREE_COACH_COPY.buyCredits, "outline", () => actions?.buyCredits(buyPlacement), true),
      button(FREE_COACH_COPY.chooseAnotherAi, "ghost", chooseAnotherAi),
    ];
  } else if (result.kind === "paused") {
    lines = <Line text={say(FREE_COACH_COPY.pausedResult)} info={pausedInfo} />;
    buttons = [
      picker
        ? button(OPENROUTER_COPY.tryAgain, "ghost", () => actions?.signIn(), false, signInOff)
        : button(FREE_COACH_COPY.dismiss, "ghost", close, true),
    ];
  } else {
    const reason = result.kind === "not-finished" ? result.reason : null;
    const line =
      result.kind === "failed"
        ? FREE_COACH_COPY.signInFailed
        : reason === null
          ? OPENROUTER_COPY.notFinished
          : FREE_COACH_COPY.notFinishedShort;
    lines = <Line text={say(line)} danger reason={reason === null ? null : say(reason)} />;
    buttons = picker
      ? [button(OPENROUTER_COPY.tryAgain, "ghost", () => actions?.signIn(), true, signInOff)]
      : [
          button(msg("common.cancel"), "ghost", close),
          button(OPENROUTER_COPY.tryAgain, "default", () => actions?.signIn(), true, signInOff),
        ];
  }

  if (picker) {
    return (
      <div
        ref={host}
        data-free-coach-result={buying ? "buy-credits" : result.kind}
        className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface-2 px-3 py-2.5 text-xs text-ink-2"
      >
        <span className="min-w-0 flex-[1_1_220px]">{lines}</span>
        <span className="flex flex-wrap items-center gap-2">{buttons}</span>
      </div>
    );
  }
  return (
    <SetupSubPanel name="free-coach" placement={placement === "reply" ? "reply" : undefined}>
      <div
        data-free-coach-result={buying ? "buy-credits" : result.kind}
        className={cn(
          "flex min-w-0 flex-wrap gap-x-7 gap-y-3",
          placement === "reply" ? "items-start" : "items-center",
        )}
      >
        <div
          className={cn(
            "min-w-52 flex-1 text-xs text-ink-2",
            placement === "reply" ? "leading-4" : "leading-normal",
          )}
        >
          {lines}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{buttons}</div>
      </div>
    </SetupSubPanel>
  );
}

function Line(props: {
  readonly text: string;
  readonly danger?: boolean;
  readonly reason?: string | null;
  readonly info?: ReactNode;
}): ReactElement {
  return (
    <>
      <p
        role="status"
        aria-live="polite"
        className={`m-0 flex items-center gap-1 ${props.danger === true ? "text-danger" : ""}`}
      >
        <span className="min-w-0">{props.text}</span>
        {props.info}
      </p>
      {props.reason == null ? null : <p className="mt-0.5 mb-0">{props.reason}</p>}
    </>
  );
}
