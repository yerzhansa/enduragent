import { usePhrasebook } from "@enduragent/i18n/react";
import { CircleAlert, LoaderCircle } from "lucide-react";
import { chatFeedbackMessage, repeatsSpendBanner } from "./copy";
import type { ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { useEnduragentStore } from "../../state/store";
import { useWireMessageText } from "./use-wire-message-text";

export const RETRY_WAIT_COPY = {
  question: "chat.notice.retryAfterPlanQuestions",
  correction: "chat.notice.retryAfterPlanCorrection",
} as const;

export function Notice(props: { readonly inPlanCreation?: boolean }): ReactElement | null {
  const { say } = usePhrasebook();
  const notice = useEnduragentStore((state) => state.chat.notice);
  const descriptor = useEnduragentStore((state) => state.chat.noticeMessage);
  const tone = useEnduragentStore((state) => state.chat.noticeTone);
  const noticeRetry = useEnduragentStore((state) => state.chat.noticeRetry);
  const noticeAddCredits = useEnduragentStore((state) => state.chat.noticeAddCredits);
  const retryWaitsForPlan = useEnduragentStore((state) => state.chat.retryWaitsForPlan);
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
  const waitingFor = noticeRetry ? retryWaitsForPlan : null;
  return (
    <div
      className={`chat-notice ${quiet ? "sr-only" : "flex items-center justify-between gap-inset rounded-ctl p-row"} ${
        danger
          ? "border border-danger/40 bg-surface text-sm leading-5 text-danger"
          : "bg-surface-2 text-xs leading-4 text-ink-2"
      }`}
      role={danger ? "alert" : "status"}
      data-tone={tone}
      hidden={!hasNoticeText && !noticeRetry}
    >
      {repeated && noticeRetry ? <span className="sr-only">{text}</span> : null}
      {showText || waitingFor !== null ? (
        <span className="flex min-w-0 items-center gap-inset">
          {danger ? <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          {waitingFor === null ? (
            <span>{text}</span>
          ) : (
            <span className="grid">
              {showText ? <span>{text}</span> : null}
              <span className="text-xs leading-4 text-ink-2">
                {say(RETRY_WAIT_COPY[waitingFor])}
              </span>
            </span>
          )}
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
  const actions = useEnduragentStore((state) => state.chatActions);
  if (retryRequired === null) return null;
  return (
    <Button
      type="button"
      className="chat-discard text-ink-2 hover:text-ink"
      variant="ghost"
      size="xs"
      disabled={workBlocked || actions === null}
      onClick={() => actions?.discardRetry()}
    >
      {say("chat.notice.discardMessage")}
    </Button>
  );
}

export function RetryBar(): ReactElement {
  const { say } = usePhrasebook();
  const noticeRetry = useEnduragentStore((state) => state.chat.noticeRetry);
  const blocked = useEnduragentStore(
    (state) => state.chat.workBlocked || state.chat.retryWaitsForPlan !== null,
  );
  const actions = useEnduragentStore((state) => state.chatActions);

  return (
    <Button
      type="button"
      className="chat-retry shrink-0"
      variant="outline"
      size="xs"
      hidden={!noticeRetry}
      disabled={blocked || actions === null}
      onClick={() => {
        if (!noticeRetry || blocked) return;
        actions?.retry();
      }}
    >
      {say("chat.notice.retryMessage")}
    </Button>
  );
}
