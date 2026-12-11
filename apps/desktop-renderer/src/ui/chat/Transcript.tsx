import { usePhrasebook } from "@enduragent/i18n/react";
import { ChatTurn } from "@enduragent/ui";
import {
  Activity,
  CalendarDays,
  Check,
  CircleAlert,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  X,
} from "lucide-react";
import type { ReactElement } from "react";
import type { PlanHandoffSuggestion } from "@enduragent/coach-contract";
import type {
  ChatChoiceView,
  ChatMessageView,
  ChatTranscriptItemView,
} from "../../state/chat-slice";
import { cn } from "@enduragent/ui";
import { Button } from "@enduragent/ui";
import { canType, setupReady } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { AthleteMessage, CaptionedAthleteMessage } from "./AthleteMessage";
import { CoachMessage } from "./CoachMessage";
import { PlanReferenceCard } from "./PlanReferenceCard";
import { StreamingMessage } from "./StreamingMessage";
import { PlanCreationDiscardConsequence } from "./plan-creation/chrome";
import { PlanCreationConversation } from "./plan-creation/FlowCard";
import { CoachCard } from "./CoachCards";
import { AddOpenRouterCreditsButton, FreeModelBlockedNotice } from "./Notice";
import { useWireMessageText } from "./use-wire-message-text";
import { useRowHighlight } from "./search-marks";

function PlanHandoffCard(props: { readonly suggestion: PlanHandoffSuggestion }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <aside className="mt-row grid gap-inset rounded-card border border-line-2 bg-surface p-5 shadow-elev-1">
      <p className="m-0 text-xs font-semibold uppercase tracking-wide text-ink-2">
        {say("chat.transcript.request")}
      </p>
      <h3 className="m-0 text-base font-semibold leading-6">{props.suggestion.title}</h3>
      <p className="m-0 text-sm leading-5 text-ink-2">{say("chat.transcript.handoff.ended")}</p>
    </aside>
  );
}

function FailedAthleteLine(props: { readonly message: ChatMessageView }): ReactElement {
  const { say } = usePhrasebook();
  const workBlocked = useEnduragentStore((state) => state.chat.workBlocked);
  const retryRequired = useEnduragentStore((state) => state.chat.retryRequired);
  const canDrain = useEnduragentStore(setupReady);
  const typingAllowed = useEnduragentStore(canType);
  const actions = useEnduragentStore((state) => state.chatActions);
  const error = props.message.error;
  const text = useWireMessageText(error ?? "", props.message.errorMessage);
  return (
    <div className="flex min-w-0 items-center gap-inset">
      <CircleAlert className="size-3.5 shrink-0 text-danger" aria-hidden="true" />
      {error == null || props.message.errorNotice !== undefined ? null : (
        <span className="sr-only" role="alert">
          {text}
        </span>
      )}
      {props.message.text.length === 0 ? null : (
        <div className="min-w-0 flex-1">
          <AthleteMessage text={props.message.text} />
        </div>
      )}
      {retryRequired === null ? null : (
        <Button
          type="button"
          className="chat-message-discard shrink-0 text-ink-2 hover:text-ink"
          variant="ghost"
          size="icon-sm"
          aria-label={say("chat.notice.discardMessageLabel")}
          disabled={!typingAllowed || workBlocked || actions === null}
          onClick={() => actions?.discardRetry()}
        >
          <X aria-hidden="true" />
        </Button>
      )}
      <Button
        type="button"
        className="chat-message-retry shrink-0"
        variant="ghost"
        size="icon-sm"
        aria-label={say("chat.notice.retryMessage")}
        disabled={!canDrain || workBlocked || actions === null}
        onClick={() => {
          if (!canDrain || workBlocked) return;
          actions?.retry();
        }}
      >
        <RefreshCw aria-hidden="true" />
      </Button>
    </div>
  );
}

function FailureNotice(props: { readonly message: ChatMessageView }): ReactElement {
  if (props.message.errorNotice === "free-model-blocked") return <FreeModelBlockedNotice />;
  return <ProviderFailureNotice message={props.message} />;
}

function ProviderFailureNotice(props: { readonly message: ChatMessageView }): ReactElement {
  const text = useWireMessageText(props.message.error ?? "", props.message.errorMessage);
  return (
    <div className="chat-error-notice flex flex-wrap items-center justify-between gap-inset rounded-ctl border border-danger/40 bg-surface p-row text-sm leading-5 text-danger">
      <span className="flex min-w-0 items-center gap-inset">
        <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
        <span role="alert">{text}</span>
      </span>
      {props.message.errorNotice === "add-credits" ? <AddOpenRouterCreditsButton /> : null}
    </div>
  );
}

function MessageRow(props: {
  readonly message: ChatMessageView;
  readonly bufferedStreaming: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  const message = props.message;
  const sourceMessageId = message.turnId ?? message.id;
  const handoffHidden = useEnduragentStore((state) => {
    const sent = state.chat.sentHandoffMessageIds;
    return sent === null || sent.includes(sourceMessageId);
  });
  const streaming = message.role === "coach" && message.delivery === "streaming";
  const silent = message.historical || message.role === "athlete";
  const highlight = useRowHighlight(message.id);
  const inlineRetry = message.retry === true && message.errorNotice !== "free-model-blocked";

  const turn = (
    <ChatTurn
      speaker={message.role}
      label={
        message.role === "athlete"
          ? say("chat.transcript.athleteLabel")
          : say("chat.transcript.coachLabel")
      }
      className={
        message.role === "athlete" && inlineRetry
          ? "py-inset ps-ctl-px pe-inset"
          : undefined
      }
      data-message-id={message.id}
      data-timeline-seq={message.seq}
      data-delivery={message.delivery}
      aria-live={silent ? "off" : undefined}
      aria-atomic={message.role === "coach" ? "true" : "false"}
      aria-busy={streaming ? "true" : undefined}
    >
      {message.role === "athlete" ? (
        <div className="grid gap-2.5">
          {message.attachments?.map((attachment) => {
            const Icon =
              attachment.kind === "activity"
                ? Activity
                : attachment.kind === "workout"
                  ? CalendarDays
                  : attachment.kind === "image"
                    ? ImageIcon
                    : FileText;
            return (
              <div
                key={attachment.attachmentId}
                className="grid grid-cols-[32px_minmax(0,1fr)] items-center gap-2.5 rounded-md bg-bg-2 p-2.5"
              >
                <span className="flex size-8 items-center justify-center text-ink-2">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <strong className="block truncate text-sm leading-5">
                    {attachment.displayName}
                  </strong>
                  <small className="block text-xs leading-4 text-ink-2">
                    {attachment.extension.toUpperCase()}
                  </small>
                </span>
              </div>
            );
          })}
          {inlineRetry ? (
            <FailedAthleteLine message={message} />
          ) : message.text.length === 0 ? null : (
            <AthleteMessage text={message.text} highlight={highlight} />
          )}
        </div>
      ) : streaming && props.bufferedStreaming && message.message === undefined ? (
        <StreamingMessage messageId={message.id} />
      ) : (
        <div className="min-w-0">
          <CoachMessage text={message.text} message={message.message} highlight={highlight} />
          {message.planReference === undefined ? null : (
            <PlanReferenceCard selection={message.planReference} />
          )}
          {message.planHandoff === undefined || handoffHidden ? null : (
            <PlanHandoffCard suggestion={message.planHandoff} />
          )}
        </div>
      )}
    </ChatTurn>
  );
  if (message.caption !== undefined) {
    return <CaptionedAthleteMessage caption={message.caption}>{turn}</CaptionedAthleteMessage>;
  }
  const failed = message.role === "athlete" && message.retry === true;
  if (!failed || message.errorNotice === undefined) return turn;
  return (
    <div className="grid gap-inset">
      {turn}
      <FailureNotice message={message} />
    </div>
  );
}

function ChoiceRow(props: { readonly choice: ChatChoiceView }): ReactElement {
  const { say } = usePhrasebook();
  const choice = props.choice;
  return (
    <article
      className="grid grid-cols-[var(--ctl-h-sm)_minmax(0,1fr)] items-center gap-2.5 rounded-card bg-sunk p-3"
      aria-label={say("chat.transcript.choice")}
      aria-live={choice.historical ? "off" : undefined}
    >
      <span
        className={cn(
          "grid size-8 place-items-center rounded-full",
          choice.skipped ? "bg-surface-2 text-ink-2" : "bg-ok/16 text-ok",
        )}
      >
        {choice.skipped ? (
          <X className="size-4" aria-hidden="true" />
        ) : (
          <Check className="size-4" aria-hidden="true" />
        )}
      </span>
      <div className="grid gap-[calc(var(--inset)/2)]">
        <p className="m-0 text-xs font-semibold leading-4 text-ink-2">
          {say("chat.transcript.choice")}
        </p>
        <strong className="text-sm font-medium leading-5">
          {choice.skipped ? say("chat.notice.questionSkipped") : choice.label}
        </strong>
        {choice.consequence === null ? null : (
          <p className="m-0 text-xs leading-4 text-ink-2">
            {choice.skipped ? say("chat.notice.choiceUnchanged") : choice.consequence}
          </p>
        )}
      </div>
    </article>
  );
}

export function transcriptItemKey(item: ChatTranscriptItemView): string {
  switch (item.kind) {
    case "message":
      return `message:${item.message.id}`;
    case "choice":
      return `choice:${item.choice.id}`;
    case "plan-creation":
      return `plan-creation:${item.model?.creationId ?? "active"}`;
    case "plan-creation-discard":
      return `plan-creation-discard:${item.eventId}`;
    case "coach-card":
      return `coach-card:${item.card.cardId}`;
    default: {
      const exhaustive: never = item;
      return exhaustive;
    }
  }
}

export function TranscriptItem(props: {
  readonly item: ChatTranscriptItemView;
  readonly bufferedStreaming: boolean;
}): ReactElement | null {
  const item = props.item;
  switch (item.kind) {
    case "message":
      return <MessageRow message={item.message} bufferedStreaming={props.bufferedStreaming} />;
    case "choice":
      return <ChoiceRow choice={item.choice} />;
    case "plan-creation":
      return <PlanCreationConversation model={item.model} />;
    case "plan-creation-discard":
      return <PlanCreationDiscardConsequence eventId={item.eventId} />;
    case "coach-card":
      return <CoachCard view={item.card} />;
    default: {
      const exhaustive: never = item;
      return exhaustive;
    }
  }
}

export function ConversationTranscript(props: {
  readonly messages: readonly ChatMessageView[];
  readonly timeline?: readonly ChatTranscriptItemView[];
  readonly bufferedStreaming?: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  const timeline = props.timeline ?? [];
  const messages = props.messages;
  const items =
    timeline.length > 0
      ? timeline
      : messages.map((message) => ({ kind: "message" as const, message }));

  return (
    <section
      className="chat-transcript grid gap-[18px]"
      role="log"
      aria-live="polite"
      aria-relevant="additions text"
      aria-atomic="false"
      aria-label={say("chat.transcript.label")}
    >
      <div className="chat-messages grid gap-7">
        {items.length === 0 ? null : (
          <div className="contents">
            {items.map((item) => (
              <TranscriptItem
                key={transcriptItemKey(item)}
                item={item}
                bufferedStreaming={props.bufferedStreaming ?? false}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function Transcript(): ReactElement {
  const timeline = useEnduragentStore((state) => state.chat.timeline);
  const messages = useEnduragentStore((state) => state.chat.messages);
  return <ConversationTranscript messages={messages} timeline={timeline} bufferedStreaming />;
}
