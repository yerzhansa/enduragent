import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, buttonVariants, cn, InfoTooltip } from "@enduragent/ui";
import { CircleAlert, ExternalLink } from "lucide-react";
import type { ReactElement } from "react";
import { chatNotice, type ChatNotice } from "../../coach-chat/notice";
import type { CoachSignInProvider } from "../../onboarding/coach-setup";
import { chatGptReady } from "../../onboarding/machine";
import { coachSetup, setupSignInBlocked } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { useCoachProviderName } from "../onboarding/CoachSetupTimeline";
import { API_CREDIT_PAGES, NOTICE_BUTTONS, noticeView, type NoticeButton } from "./copy";

export function useCoachSignIn(): ((provider: CoachSignInProvider) => void) | null {
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const surface = useEnduragentStore((state) => state.onboarding);
  const blocked = useEnduragentStore(setupSignInBlocked);
  if (actions === null || blocked) return null;
  return (provider) => {
    if (provider === "chatgpt") {
      actions.openRouter.dismiss();
      actions.selectProvider("openai-codex");
      if (!chatGptReady(surface.wizard)) actions.startChatGptLogin();
      return;
    }
    actions.selectProvider("openrouter");
    const saved = surface.wizard.credentialStatus.openrouter === "configured";
    if (!saved || surface.configuration?.active?.provider === "openrouter") {
      actions.openRouter.start();
      return;
    }
    actions.openRouter.dismiss();
    actions.saveModelKey();
  };
}

function useAnswerMarks(notice: ChatNotice) {
  const turnId = notice.kind === "stopped" ? notice.stopped.turnId : "";
  const retry = useEnduragentStore((state) => state.coachChat.actions[`retry:${turnId}`]);
  const discard = useEnduragentStore((state) => state.coachChat.actions[`discard:${turnId}`]);
  return [retry, discard];
}

function useNoticeButtons(notice: ChatNotice, activeProvider: string | null) {
  const signIn = useCoachSignIn();
  const onboarding = useEnduragentStore((state) => state.onboardingActions);
  const chat = useEnduragentStore((state) => state.coachChatActions);
  const setActiveView = useEnduragentStore((state) => state.setActiveView);
  const busy = useAnswerMarks(notice).includes("busy");
  const openSettings = (): void => setActiveView("settings");
  const answer = (kind: "retry" | "discard"): void => {
    if (notice.kind !== "stopped") return;
    const { turnId } = notice.stopped;
    void chat?.act(`${kind}:${turnId}`, { kind, turnId });
  };
  const signsIn = activeProvider === "openai-codex";
  const presses: Record<NoticeButton, (() => void) | null> = {
    chatGpt: signIn && (() => signIn("chatgpt")),
    openRouter: signIn && (() => signIn("openrouter")),
    signInAgain: signsIn ? signIn && (() => signIn("chatgpt")) : openSettings,
    pickModel: openSettings,
    openSettings,
    editKey: openSettings,
    openPrivacy: () => onboarding?.openRouter.openPrivacySettings(),
    addCredits: () => onboarding?.openRouter.addCredits(),
    addApiCredit: null,
    retry: busy || (notice.kind === "stopped" && !notice.canRetry) ? null : () => answer("retry"),
    discard: busy ? null : () => answer("discard"),
  };
  return presses;
}

function Notice({ notice }: { readonly notice: ChatNotice }): ReactElement {
  const { say, format } = usePhrasebook();
  const provider = useCoachProviderName();
  const activeProvider = useEnduragentStore(
    (state) => state.onboarding.configuration?.active?.provider ?? null,
  );
  const presses = useNoticeButtons(notice, activeProvider);
  const failed = useAnswerMarks(notice).some(
    (mark) => mark !== undefined && mark !== "busy" && mark !== "gone",
  );
  const amount = (usd: number): string =>
    format.number(usd, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" });
  const { text, danger, info, buttons } = noticeView(notice, { provider, activeProvider, amount });
  const notSaved = notice.kind === "stopped" && notice.stopped.reason === "not-saved";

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
        <a key={id} className={className} href={href} target="_blank" rel="noreferrer">
          {content}
        </a>
      );
    }
    const press = presses[id];
    return (
      <Button
        key={id}
        variant={variant}
        size="xs"
        disabled={press === null}
        onClick={() => press?.()}
      >
        {content}
      </Button>
    );
  };

  return (
    <div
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
          <InfoTooltip label={say(info.title)} title={say(info.title)}>
            {say(info.body)}
          </InfoTooltip>
        )}
      </span>
      {buttons.length === 0 ? null : (
        <span className="flex flex-wrap items-center gap-2">{buttons.map(button)}</span>
      )}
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
  const notice = chatNotice(chat, setup);
  return notice === null ? null : <Notice key={notice.kind} notice={notice} />;
}
