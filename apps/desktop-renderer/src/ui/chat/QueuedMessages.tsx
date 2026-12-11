import { chatFeedbackMessage } from "./copy";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { QueuedMessageList, QueuedMessageRow } from "@enduragent/ui";
import { useEnduragentStore } from "../../state/store";
import { canType, coachSetup, setupReady } from "../../state/onboarding-slice";

export function QueuedMessages(): ReactElement | null {
  const { say, format } = usePhrasebook();
  const queued = useEnduragentStore((state) => state.chat.queued);
  const workBlocked = useEnduragentStore((state) => state.chat.workBlocked);
  const retryRequired = useEnduragentStore((state) => state.chat.retryRequired);
  const queueMutationError = useEnduragentStore((state) => state.chat.queueMutationError) ?? null;
  const queueMutationErrorMessage =
    queueMutationError === null ? null : chatFeedbackMessage(queueMutationError);
  const actions = useEnduragentStore((state) => state.chatActions);
  const canDrain = useEnduragentStore(setupReady);
  const typingAllowed = useEnduragentStore(canType);
  const headShownAbove = useEnduragentStore((state) => coachSetup(state).waitingMessage !== null);
  const offset = headShownAbove ? 1 : 0;
  const listed = queued.slice(offset);

  if (listed.length === 0) return null;
  const queueLabel = say("chat.queued.count", {
    count: listed.length,
    number: format.number(listed.length),
  });

  return (
    <QueuedMessageList
      className="mb-row"
      title={say("chat.queued.title")}
      count={format.number(listed.length, { useGrouping: false })}
      announcement={queueLabel}
      aria-label={say("chat.queued.label", { queueLabel })}
      notice={
        queueMutationError !== null ? (
          <p
            className="m-0 border-t border-line px-ctl-px py-inset text-xs text-danger"
            role="status"
          >
            {queueMutationErrorMessage === null
              ? queueMutationError
              : say(queueMutationErrorMessage)}
          </p>
        ) : retryRequired !== null ? (
          <p className="m-0 border-t border-line px-ctl-px py-inset text-xs text-ink-2">
            {say("chat.queued.waitingForRetry")}
          </p>
        ) : null
      }
    >
      {listed.map((message, index) => (
        <QueuedMessageRow
          key={message.id}
          command={message.command}
          actions={
            <>
              {message.command && message.restored ? (
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={!canDrain || workBlocked || actions === null || retryRequired !== null}
                  onClick={() => actions?.runQueuedCommand(message.id)}
                >
                  {say("chat.queued.run")}
                </Button>
              ) : null}
              <Button
                className="chat-queue__remove text-ink-2 hover:text-ink"
                variant="ghost"
                size="xs"
                aria-label={say("chat.queued.removeLabel", {
                  number: format.number(index + 1 + offset),
                })}
                disabled={!typingAllowed || workBlocked || actions === null}
                onClick={() => actions?.removeQueued(message.id)}
              >
                {say("chat.queued.remove")}
              </Button>
            </>
          }
        >
          {message.text}
        </QueuedMessageRow>
      ))}
    </QueuedMessageList>
  );
}
