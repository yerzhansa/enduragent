import type { AiFailedHold } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { CircleAlert, ExternalLink, LoaderCircle } from "lucide-react";
import { chatFeedbackMessage, repeatsSpendBanner } from "./copy";
import type { ReactElement } from "react";
import { Button, buttonVariants, cn, InfoTooltip } from "@enduragent/ui";
import { canType, coachSetup, setupReady, setupSignInBlocked } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { COACH_AI_PICKER_COPY } from "../onboarding/copy";
import { useCoachProviderName } from "../onboarding/CoachSetupTimeline";
import { startCoachSignIn } from "./AiNeededCard";
import { FREE_MODEL_COPY } from "./FreeModelCard";
import { useWireMessageText } from "./use-wire-message-text";

export function Notice(props: {
  readonly inPlanCreation?: boolean;
  readonly className?: string;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const notice = useEnduragentStore((state) => state.chat.notice);
  const descriptor = useEnduragentStore((state) => state.chat.noticeMessage);
  const tone = useEnduragentStore((state) => state.chat.noticeTone);
  const noticeRetry = useEnduragentStore((state) => state.chat.noticeRetry);
  const noticeAddCredits = useEnduragentStore((state) => state.chat.noticeAddCredits);
  const spendSummary = useEnduragentStore((state) => state.settings.spend.summary);
  const message = notice === null ? null : chatFeedbackMessage(notice);
  const text = useWireMessageText(
    descriptor !== undefined || message === null ? (notice ?? "") : say(message),
    descriptor,
  );
  const hasNoticeText = /\S/u.test(text);
  const planCreation = useEnduragentStore((state) => state.chat.planCreation);
  if ((planCreation !== null) !== (props.inPlanCreation === true)) return null;
  const repeated = repeatsSpendBanner(notice, spendSummary);
  const quiet = repeated && !noticeRetry;
  const danger = tone === "danger" && !quiet;
  const showText = (hasNoticeText && !repeated) || !noticeRetry;
  return (
    <div
      className={cn(
        "chat-notice",
        quiet ? "sr-only" : "flex items-center justify-between gap-inset rounded-ctl p-row",
        danger
          ? "border border-danger/40 bg-surface text-sm leading-5 text-danger"
          : "border border-line bg-surface-2 text-xs leading-4 text-ink-2",
        props.className,
      )}
      role={danger ? "alert" : "status"}
      data-tone={tone}
      hidden={!hasNoticeText && !noticeRetry}
    >
      {repeated && noticeRetry ? <span className="sr-only">{text}</span> : null}
      {showText ? (
        <span className="flex min-w-0 items-center gap-inset">
          {danger ? <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          <span>{text}</span>
        </span>
      ) : null}
      {noticeAddCredits && hasNoticeText ? <AddOpenRouterCreditsButton /> : null}
      <span className="flex shrink-0 items-center gap-inset" hidden={!noticeRetry}>
        <DiscardRetryButton />
        <RetryBar />
      </span>
    </div>
  );
}

export function CoachProgress(): ReactElement | null {
  const { say } = usePhrasebook();
  const progress = useEnduragentStore((state) => state.chat.coachProgress ?? null);
  const message = progress === null ? null : chatFeedbackMessage(progress);
  if (progress === null) return null;
  const label = message === null ? progress : say(message);
  return (
    <div
      className="coach-progress mt-row flex items-center gap-inset text-sm leading-5 text-ink"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
    >
      <LoaderCircle
        className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
        aria-hidden="true"
      />
      <span>{label}</span>
    </div>
  );
}

export function AddOpenRouterCreditsButton(): ReactElement {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.chatActions);
  return (
    <Button
      type="button"
      className="chat-add-credits shrink-0"
      variant="outline"
      size="xs"
      disabled={actions === null}
      onClick={() => actions?.openOpenRouterCredits()}
    >
      {say("chat.notice.addCredits")}
    </Button>
  );
}

function DiscardRetryButton(): ReactElement | null {
  const { say } = usePhrasebook();
  const retryRequired = useEnduragentStore((state) => state.chat.retryRequired);
  const workBlocked = useEnduragentStore((state) => state.chat.workBlocked);
  const typingAllowed = useEnduragentStore(canType);
  const actions = useEnduragentStore((state) => state.chatActions);
  if (retryRequired === null) return null;
  return (
    <Button
      type="button"
      className="chat-discard text-ink-2 hover:text-ink"
      variant="ghost"
      size="xs"
      disabled={!typingAllowed || workBlocked || actions === null}
      onClick={() => actions?.discardRetry()}
    >
      {say("chat.notice.discardMessage")}
    </Button>
  );
}

export function RetryBar(): ReactElement {
  const { say } = usePhrasebook();
  const noticeRetry = useEnduragentStore((state) => state.chat.noticeRetry);
  const blocked = useEnduragentStore((state) => state.chat.workBlocked);
  const canDrain = useEnduragentStore(setupReady);
  const actions = useEnduragentStore((state) => state.chatActions);

  return (
    <Button
      type="button"
      className="chat-retry shrink-0"
      variant="outline"
      size="xs"
      hidden={!noticeRetry}
      disabled={!canDrain || blocked || actions === null}
      onClick={() => {
        if (!canDrain || !noticeRetry || blocked) return;
        actions?.retry();
      }}
    >
      {say("chat.notice.retryMessage")}
    </Button>
  );
}

const KEY_NOTICE_COPY = {
  auth: (provider: string): Message => msg("chat.keyNotice.auth", { provider }),
  billing: (provider: string): Message => msg("chat.keyNotice.billing", { provider }),
  billingOpenRouter: (provider: string): Message =>
    msg("chat.keyNotice.billingOpenRouter", { provider }),
  model: msg("chat.keyNotice.model"),
  chatGptPlansTitle: msg("chat.keyNotice.chatGptPlansTitle"),
  chatGptAuthInfo: msg("chat.keyNotice.chatGptAuthInfo"),
  chatGptBillingInfo: msg("chat.keyNotice.chatGptBillingInfo"),
  claudePlansTitle: msg("chat.keyNotice.claudePlansTitle"),
  claudeAuthInfo: msg("chat.keyNotice.claudeAuthInfo"),
  editKey: msg("chat.keyNotice.editKey"),
  addApiCredit: msg("chat.keyNotice.addApiCredit"),
  pickModel: msg("chat.keyNotice.pickModel"),
  addCredits: msg("chat.notice.addCredits"),
} as const;

const API_CREDIT_PAGES: Readonly<Record<string, string>> = {
  openai: "https://platform.openai.com/settings/organization/billing/overview",
  anthropic: "https://console.anthropic.com/settings/billing",
};

type KeyAction =
  | "chatgpt"
  | "openrouter"
  | "edit-key"
  | "pick-model"
  | "add-api-credit"
  | "add-credits";

const KEY_ACTION_VARIANTS = {
  chatgpt: "default",
  "pick-model": "default",
  openrouter: "outline",
  "add-credits": "outline",
  "edit-key": "ghost",
  "add-api-credit": "ghost",
} as const satisfies Record<KeyAction, "default" | "outline" | "ghost">;

interface KeyNoticeView {
  readonly text: Message;
  readonly info: { readonly title: Message; readonly body: Message } | null;
  readonly actions: readonly KeyAction[];
}

function keyNoticeView(hold: AiFailedHold, name: string): KeyNoticeView {
  const { provider, errorKind } = hold;
  if (errorKind === "model") {
    return { text: KEY_NOTICE_COPY.model, info: null, actions: ["pick-model", "edit-key"] };
  }
  if (provider === "openrouter" && errorKind === "billing") {
    return { text: KEY_NOTICE_COPY.billingOpenRouter(name), info: null, actions: ["add-credits"] };
  }
  const creditPage = errorKind === "billing" && provider in API_CREDIT_PAGES;
  const fix: KeyAction = creditPage ? "add-api-credit" : "edit-key";
  const text = errorKind === "auth" ? KEY_NOTICE_COPY.auth(name) : KEY_NOTICE_COPY.billing(name);
  if (provider === "openai") {
    return {
      text,
      info: {
        title: KEY_NOTICE_COPY.chatGptPlansTitle,
        body:
          errorKind === "auth"
            ? KEY_NOTICE_COPY.chatGptAuthInfo
            : KEY_NOTICE_COPY.chatGptBillingInfo,
      },
      actions: ["chatgpt", "openrouter", fix],
    };
  }
  const info =
    provider === "anthropic" && errorKind === "auth"
      ? { title: KEY_NOTICE_COPY.claudePlansTitle, body: KEY_NOTICE_COPY.claudeAuthInfo }
      : null;
  return { text, info, actions: ["openrouter", fix] };
}

function openCoachAiSettings(): void {
  useEnduragentStore.getState().setActiveView("settings");
}

let recheckArmed = false;

export function recheckOnReturn(recheck: () => void): void {
  if (recheckArmed) return;
  recheckArmed = true;
  window.addEventListener(
    "focus",
    () => {
      recheckArmed = false;
      recheck();
    },
    { once: true },
  );
}

export function KeyNotice(props: { readonly className?: string }): ReactElement | null {
  const { say } = usePhrasebook();
  const providerName = useCoachProviderName();
  const hold = useEnduragentStore((state) => coachSetup(state).keyNotice);
  const surface = useEnduragentStore((state) => state.onboarding);
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const chatActions = useEnduragentStore((state) => state.chatActions);
  const blocked = useEnduragentStore(setupSignInBlocked);
  if (hold === null) return null;
  const view = keyNoticeView(hold, providerName(hold.provider));
  const disabled = blocked || actions === null;
  const button = (action: KeyAction): ReactElement => {
    const variant = KEY_ACTION_VARIANTS[action];
    if (action === "add-api-credit") {
      return (
        <a
          key={action}
          className={cn(buttonVariants({ variant, size: "xs" }))}
          href={API_CREDIT_PAGES[hold.provider]}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            if (chatActions !== null) recheckOnReturn(() => chatActions.recheckHeldAi());
          }}
        >
          {say(KEY_NOTICE_COPY.addApiCredit)}
          <ExternalLink aria-hidden="true" />
        </a>
      );
    }
    const label: Record<Exclude<KeyAction, "add-api-credit">, Message> = {
      chatgpt: COACH_AI_PICKER_COPY.chatGptAction,
      openrouter: COACH_AI_PICKER_COPY.openRouterAction,
      "edit-key": KEY_NOTICE_COPY.editKey,
      "pick-model": KEY_NOTICE_COPY.pickModel,
      "add-credits": KEY_NOTICE_COPY.addCredits,
    };
    const run = (): void => {
      if (action === "edit-key" || action === "pick-model") openCoachAiSettings();
      else if (action === "add-credits") {
        chatActions?.openOpenRouterCredits();
        if (chatActions !== null) recheckOnReturn(() => chatActions.recheckHeldAi());
      } else if (actions !== null && !blocked) startCoachSignIn(action, actions, surface);
    };
    return (
      <Button
        key={action}
        type="button"
        variant={variant}
        size="xs"
        disabled={action === "chatgpt" || action === "openrouter" ? disabled : false}
        onClick={run}
      >
        {say(label[action])}
        {action === "add-credits" ? <ExternalLink aria-hidden="true" /> : null}
      </Button>
    );
  };
  return (
    <div
      className={cn(
        "chat-key-notice flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border border-danger/40 bg-surface p-row text-sm leading-5 text-danger",
        props.className,
      )}
      role="alert"
      data-key-notice={hold.errorKind}
    >
      <span className="flex min-w-0 flex-[1_1_280px] items-center gap-inset">
        <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{say(view.text)}</span>
        {view.info === null ? null : (
          <InfoTooltip label={say(view.info.title)} title={say(view.info.title)}>
            {say(view.info.body)}
          </InfoTooltip>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-2">{view.actions.map(button)}</span>
    </div>
  );
}

function OpenRouterPageButton(props: {
  readonly page: "credits" | "privacy";
  readonly variant: "default" | "outline";
}): ReactElement {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.onboardingActions);
  return (
    <Button
      type="button"
      variant={props.variant}
      size="xs"
      disabled={actions === null}
      onClick={() =>
        props.page === "credits"
          ? actions?.openRouter.addCredits()
          : actions?.openRouter.openPrivacySettings()
      }
    >
      {say(props.page === "credits" ? FREE_MODEL_COPY.addCredits : FREE_MODEL_COPY.openPrivacy)}
      <ExternalLink aria-hidden="true" />
    </Button>
  );
}

export function FreeModelNotice(props: { readonly className?: string }): ReactElement | null {
  const { say } = usePhrasebook();
  const shown = useEnduragentStore((state) => coachSetup(state).freeModelInUse);
  if (!shown) return null;
  return (
    <div
      className={cn(
        "chat-free-model-notice flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface-2 p-row text-xs leading-4 text-ink-2",
        props.className,
      )}
      role="status"
      data-free-model-notice="in-use"
    >
      <span className="flex min-w-0 flex-[1_1_280px] items-center gap-inset">
        <span>{say(FREE_MODEL_COPY.inUse)}</span>
        <InfoTooltip label={say(FREE_MODEL_COPY.infoTitle)} title={say(FREE_MODEL_COPY.infoTitle)}>
          {say(FREE_MODEL_COPY.info)}
        </InfoTooltip>
      </span>
      <OpenRouterPageButton page="credits" variant="outline" />
    </div>
  );
}

export function FreeModelBlockedNotice(): ReactElement {
  const { say } = usePhrasebook();
  const blocked = useEnduragentStore((state) => state.chat.workBlocked);
  const canDrain = useEnduragentStore(setupReady);
  const actions = useEnduragentStore((state) => state.chatActions);
  return (
    <div
      className="chat-error-notice flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border border-danger/40 bg-surface p-row text-sm leading-5 text-danger"
      data-free-model-notice="blocked"
    >
      <span className="flex min-w-0 flex-[1_1_240px] items-center gap-inset">
        <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
        <span role="alert">{say(FREE_MODEL_COPY.blocked)}</span>
        <InfoTooltip
          label={say(FREE_MODEL_COPY.blockedInfoTitle)}
          title={say(FREE_MODEL_COPY.blockedInfoTitle)}
        >
          {say(FREE_MODEL_COPY.blockedInfo)}
        </InfoTooltip>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <OpenRouterPageButton page="privacy" variant="default" />
        <OpenRouterPageButton page="credits" variant="outline" />
        <Button
          type="button"
          className="chat-retry"
          variant="outline"
          size="xs"
          disabled={!canDrain || blocked || actions === null}
          onClick={() => {
            if (!canDrain || blocked) return;
            actions?.retry();
          }}
        >
          {say("chat.notice.retryMessage")}
        </Button>
      </span>
    </div>
  );
}
