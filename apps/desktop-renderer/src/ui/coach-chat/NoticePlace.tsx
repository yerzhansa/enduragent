import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, buttonVariants, cn, InfoTooltip } from "@enduragent/ui";
import { CircleAlert, ExternalLink, LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactElement, type RefObject } from "react";
import { chatNotice, type ChatNotice } from "../../coach-chat/notice";
import { CHECK_AI } from "../../coach-chat/state";
import { freeCoachView, googleEntry, type FreeCoachWindowView } from "../../free-coach/view";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { BuyCreditsMessage } from "../free-coach/BuyCreditsMessage";
import { FREE_COACH_COPY } from "../free-coach/copy";
import { MessageWithHelp } from "../key-folder-message";
import { KeepFocusButton } from "../kit-next/keep-focus";
import { useCoachProviderName } from "../onboarding/CoachSetupTimeline";
import { messageBox } from "./message-box";
import {
  API_CREDIT_PAGES,
  freeCoachSignInButton,
  freeCoachSignInResult,
  NOTICE_BUTTONS,
  noticeView,
  type NoticeButton,
} from "./notice-view";
import { useCoachSignIn } from "./useCoachSignIn";
import { landFocus, moveFocus } from "../focus-landing";
import type { SetupLane } from "../../onboarding/lanes";
import type { UsageControlId } from "../../usage-events/control-ids";
import { recordUsage } from "../../usage-events/record";

const NOTICE_USAGE: Readonly<Record<NoticeButton, UsageControlId>> = {
  chatGpt: "chat.notice.sign-in-chatgpt",
  openRouter: "chat.notice.sign-in-openrouter",
  signInAgain: "chat.notice.sign-in-again",
  pickModel: "chat.notice.pick-model",
  openSettings: "chat.notice.open-settings",
  editKey: "chat.notice.edit-key",
  openPrivacy: "chat.notice.openrouter-privacy",
  addCredits: "chat.notice.openrouter-credits",
  addApiCredit: "chat.notice.provider-billing",
  retry: "chat.notice.retry",
  discard: "chat.notice.discard",
  buyCredits: "chat.notice.buy-credits",
  chooseAnotherAi: "chat.notice.choose-another-ai",
  fixKey: "chat.notice.fix-key",
  changeAi: "chat.notice.change-ai",
  changeAiLast: "chat.notice.change-ai",
  checkAgain: "chat.notice.check-again",
  freeCoachSignInAgain: "chat.notice.free-coach-sign-in-again",
  freeCoachTryAgain: "chat.notice.free-coach-try-again",
};

const LINK_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 text-left text-xs font-medium text-ink-2 underline underline-offset-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-64 motion-reduce:transition-none";

function buyCreditsPlacement(notice: ChatNotice, noCredits: boolean): BuyCreditsPlacement | null {
  if (notice.kind === "free-coach-low") return "low_credits_notice";
  if (notice.kind === "free-coach-other-device") return noCredits ? "exhausted_card" : null;
  return notice.kind === "free-coach-out" ? "exhausted_card" : null;
}

function noCreditsAfterSignIn(notice: ChatNotice, view: FreeCoachWindowView): boolean {
  return (
    notice.kind === "free-coach-other-device" &&
    view.lastFailure?.kind === "no-credits" &&
    !googleSignInRuns(view)
  );
}

const ACTION_BUTTON =
  "[data-notice-actions] button:not(:disabled), [data-chat-notice='buy-credits'] button:not(:disabled)";

function useFocusFirstButtonOnChange<Place extends HTMLElement>(
  shown: boolean,
): RefObject<Place | null> {
  const place = useRef<Place>(null);
  const last = useRef(shown);
  useEffect(() => {
    if (last.current === shown) return;
    last.current = shown;
    moveFocus(place.current?.querySelector<HTMLElement>(ACTION_BUTTON) ?? null);
  }, [shown]);
  return place;
}

function useFocusMessageBoxWhenGone(leaves: boolean): RefObject<HTMLDivElement | null> {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const notice = place.current;
    if (!leaves) return;
    return () => {
      if (notice?.contains(document.activeElement) === true) landFocus(messageBox());
    };
  }, [leaves]);
  return place;
}

function useFocusBuyCreditsAfterSignIn(shown: boolean): RefObject<HTMLSpanElement | null> {
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!shown) return;
    const actions = place.current;
    moveFocus(actions?.querySelector<HTMLElement>("button:not(:disabled)") ?? null, {
      landing: actions?.closest("[data-chat-notice]") ?? null,
    });
  }, [shown]);
  return place;
}

function googleSignInRuns(view: FreeCoachWindowView): boolean {
  return view.signIn !== null || view.flows.running === "sign-in";
}

function useAnswerMarks(notice: ChatNotice) {
  const turnId = notice.kind === "stopped" ? notice.stopped.turnId : "";
  const retry = useEnduragentStore((state) => state.coachChat.actions[`retry:${turnId}`]);
  const discard = useEnduragentStore((state) => state.coachChat.actions[`discard:${turnId}`]);
  return [retry, discard];
}

function useNoticeButtons(notice: ChatNotice, activeProvider: string | null, noCredits: boolean) {
  const signIn = useCoachSignIn();
  const onboarding = useEnduragentStore((state) => state.onboardingActions);
  const chat = useEnduragentStore((state) => state.coachChatActions);
  const freeCoach = useEnduragentStore((state) => state.freeCoachActions);
  const googleOff = useEnduragentStore((state) => {
    const view = freeCoachView(state);
    const { running } = view.flows;
    return googleEntry(view) === "disabled" || (running !== null && running !== "sign-in");
  });
  const rechecking = useEnduragentStore(
    (state) => state.coachChat.actions["recheck-ai"] === "busy",
  );
  const checking = useEnduragentStore((state) => state.coachChat.actions[CHECK_AI] === "busy");
  const setActiveView = useEnduragentStore((state) => state.setActiveView);
  const busy = useAnswerMarks(notice).includes("busy");
  const openSettings = (): void => setActiveView("settings");
  const answer = (kind: "retry" | "discard"): void => {
    if (notice.kind !== "stopped") return;
    const { turnId } = notice.stopped;
    void chat?.act(`${kind}:${turnId}`, { kind, turnId });
  };
  const held = notice.kind === "free-coach-held" ? notice : null;
  const heldDiscard = held?.submissionId ?? null;
  const placement = buyCreditsPlacement(notice, noCredits);
  const signsIn = activeProvider === "openai-codex";
  const switchTo = (provider: "chatgpt" | "openrouter", lane: SetupLane): (() => void) | null =>
    signIn &&
    (() => {
      if (activeProvider !== lane)
        recordUsage({ name: "ai_lane_chosen", properties: { lane, from: "notice" } });
      signIn(provider);
    });
  const presses: Record<NoticeButton, (() => void) | null> = {
    chatGpt: switchTo("chatgpt", "openai-codex"),
    openRouter: switchTo("openrouter", "openrouter"),
    signInAgain: signsIn ? signIn && (() => signIn("chatgpt")) : openSettings,
    pickModel: openSettings,
    openSettings,
    editKey: openSettings,
    openPrivacy: () => onboarding?.openRouter.openPrivacySettings(),
    addCredits: () => onboarding?.openRouter.addCredits(),
    addApiCredit: null,
    retry:
      held !== null
        ? rechecking || chat === null
          ? null
          : () => void chat.act("recheck-ai", { kind: "recheck-ai" })
        : busy || (notice.kind === "stopped" && !notice.canRetry)
          ? null
          : () => answer("retry"),
    discard:
      held !== null
        ? heldDiscard === null || chat === null
          ? null
          : () => chat.remove(heldDiscard)
        : busy
          ? null
          : () => answer("discard"),
    buyCredits:
      placement === null || freeCoach === null ? null : () => freeCoach.buyCredits(placement),
    chooseAnotherAi: freeCoach && (() => freeCoach.chooseAnotherAi()),
    fixKey: openSettings,
    changeAi: openSettings,
    changeAiLast: openSettings,
    checkAgain: checking || chat === null ? null : () => void chat.checkAi(),
    freeCoachSignInAgain: googleOff || freeCoach === null ? null : () => freeCoach.signIn(),
    freeCoachTryAgain: googleOff || freeCoach === null ? null : () => freeCoach.signIn(),
  };
  return presses;
}

function GoogleWaitInNotice(props: { readonly view: FreeCoachWindowView }): ReactElement {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.freeCoachActions);
  const { view } = props;
  const waiting =
    view.signIn !== null
      ? view.signIn.phase === "waiting-for-browser"
      : view.flows.running === "sign-in";
  const off = actions === null || !waiting;
  return (
    <>
      <span
        role="status"
        aria-live="polite"
        data-sign-in-phase="waiting-for-browser"
        className="inline-flex items-center gap-2 text-xs text-ink-2"
      >
        <LoaderCircle
          aria-hidden="true"
          className="size-3 shrink-0 animate-spin motion-reduce:animate-none"
        />
        {say("coachChat.setup.waitingForBrowser")}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-usage="free-coach.sign-in.cancel"
        disabled={off}
        onClick={() => actions?.cancel()}
      >
        {say("coachChat.setup.cancelSignIn")}
      </Button>
      <button
        type="button"
        className={LINK_CLASS}
        data-usage="free-coach.sign-in.reopen"
        disabled={off}
        onClick={() => actions?.reopen()}
      >
        {say("coachChat.setup.signInAgainPage")}
      </button>
    </>
  );
}

function Notice({ notice }: { readonly notice: ChatNotice }): ReactElement {
  const { say, format } = usePhrasebook();
  const provider = useCoachProviderName();
  const activeProvider = useEnduragentStore(
    (state) => state.onboarding.configuration?.active?.provider ?? null,
  );
  const freeCoach = useEnduragentStore(freeCoachView);
  const noCredits = noCreditsAfterSignIn(notice, freeCoach);
  const presses = useNoticeButtons(notice, activeProvider, noCredits);
  const failed = useAnswerMarks(notice).some(
    (mark) => mark !== undefined && mark !== "busy" && mark !== "gone",
  );
  const amount = (usd: number): string =>
    format.number(usd, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" });
  const view = noticeView(notice, { provider, activeProvider, amount });
  const { text, danger, info } = view;
  const notSaved = notice.kind === "stopped" && notice.stopped.reason === "not-saved";
  const otherDevice = notice.kind === "free-coach-other-device";
  const signingIn = otherDevice && googleSignInRuns(freeCoach);
  const signInResult =
    otherDevice && !signingIn ? freeCoachSignInResult(freeCoach.lastFailure) : [];
  const buttons = otherDevice ? [freeCoachSignInButton(freeCoach.lastFailure)] : view.buttons;
  const isAiCheck = notice.kind === "ai-check";
  const place = useFocusMessageBoxWhenGone(isAiCheck);
  const checkOffered = !isAiCheck || notice.status !== "refused";
  const actions = useFocusFirstButtonOnChange<HTMLSpanElement>(signingIn || !checkOffered);
  const noCreditsActions = useFocusBuyCreditsAfterSignIn(noCredits);

  const button = (id: NoticeButton): ReactElement => {
    const { text: label, variant, ...rest } = NOTICE_BUTTONS[id];
    const content = (
      <>
        {say(label)}
        {"leaves" in rest ? <ExternalLink aria-hidden="true" /> : null}
      </>
    );
    if (id === "addApiCredit" && notice.kind === "key") {
      const href = API_CREDIT_PAGES[notice.problem.provider];
      const className = cn(buttonVariants({ variant, size: "xs" }));
      return (
        <a
          key={id}
          className={className}
          data-usage={NOTICE_USAGE[id]}
          href={href}
          target="_blank"
          rel="noreferrer"
          onClick={() =>
            recordUsage({
              name: "external_link_opened",
              properties: { target: "provider-billing" },
            })
          }
        >
          {content}
        </a>
      );
    }
    const press = presses[id];
    const NoticeButton = id === "checkAgain" ? KeepFocusButton : Button;
    return (
      <NoticeButton
        key={id}
        variant={variant}
        size="xs"
        data-usage={NOTICE_USAGE[id]}
        disabled={press === null}
        onClick={() => press?.()}
      >
        {content}
      </NoticeButton>
    );
  };

  return (
    <div
      ref={place}
      role={danger ? "alert" : "status"}
      data-chat-notice={notice.kind}
      className={cn(
        "mb-2 flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border p-row",
        danger
          ? "border-danger/40 bg-surface text-sm leading-5 text-danger"
          : "border-line bg-surface-2 text-xs leading-4 text-ink-2",
      )}
    >
      <span className="flex min-w-0 flex-[1_1_280px] items-center gap-inset">
        {danger ? <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" /> : null}
        <span className="min-w-0 wrap-anywhere">{say(text)}</span>
        {info === undefined ? null : (
          <InfoTooltip
            label={say(info.title)}
            title={info.bodyOnly === true ? undefined : say(info.title)}
          >
            {say(info.body)}
          </InfoTooltip>
        )}
      </span>
      {!signingIn && buttons.length === 0 ? null : (
        <span ref={actions} data-notice-actions="" className="flex flex-wrap items-center gap-2">
          {signingIn ? <GoogleWaitInNotice view={freeCoach} /> : buttons.map(button)}
        </span>
      )}
      {signInResult.length === 0 ? null : (
        <span
          role="alert"
          data-sign-in-result=""
          className="flex basis-full flex-col gap-0.5 text-xs leading-4"
        >
          {signInResult.map((line, index) => (
            <span key={line.key} className={index === 0 ? "text-danger" : "text-ink-2"}>
              <MessageWithHelp message={line} />
            </span>
          ))}
        </span>
      )}
      {noCredits ? (
        <span
          data-sign-in-result="no-credits"
          className="flex basis-full flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs leading-4 text-ink-2"
        >
          <span className="min-w-0 flex-[1_1_220px]">{say(FREE_COACH_COPY.noCreditsForReply)}</span>
          <span
            ref={noCreditsActions}
            data-notice-actions=""
            className="flex flex-wrap items-center gap-2"
          >
            {button("buyCredits")}
            {button("chooseAnotherAi")}
          </span>
        </span>
      ) : null}
      {failed && !notSaved ? (
        <span className="basis-full text-xs text-danger" role="alert">
          {say("coachChat.actionFailed")}
        </span>
      ) : null}
    </div>
  );
}

export function NoticePlace(): ReactElement | null {
  const chat = useEnduragentStore((state) => state.coachChat);
  const setup = useEnduragentStore(coachSetup);
  const buyCredits = useEnduragentStore((state) => state.freeCoachFlows.buyCredits);
  const notice = chatNotice(chat, setup);
  const freeCoach = useEnduragentStore(freeCoachView);
  const placement =
    notice === null ? null : buyCreditsPlacement(notice, noCreditsAfterSignIn(notice, freeCoach));
  const message = placement !== null && buyCredits === placement;
  const place = useFocusFirstButtonOnChange<HTMLDivElement>(message);
  if (notice === null) return null;
  return (
    <div ref={place} className="contents">
      {message && placement !== null ? (
        <BuyCreditsMessage placement={placement} />
      ) : (
        <Notice key={notice.kind} notice={notice} />
      )}
    </div>
  );
}
