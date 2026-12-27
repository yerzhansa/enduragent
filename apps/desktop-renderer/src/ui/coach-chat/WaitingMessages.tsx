import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { waitingMessages } from "../../coach-chat/state";
import { useEnduragentStore } from "../../state/store";

export function WaitingMessages(): ReactElement | null {
  const { say } = usePhrasebook();
  const chat = useEnduragentStore((state) => state.coachChat);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  const { inFrame, reason } = waitingMessages(chat);
  const unread = chat.state?.unread.includes("queue") ?? false;
  const count = inFrame.length;
  if (count === 0 && !unread) return null;
  return (
    <section
      aria-label={
        unread ? say("coachChat.waiting.title") : say("coachChat.waiting.label", { count })
      }
      className="flex min-w-0 flex-col"
    >
      <div className="flex min-h-8 items-center justify-between gap-3 py-1.5 pr-3 pl-4">
        <div className="grid min-w-0 gap-0.5 text-xs">
          <h2 className="m-0 text-xs font-semibold text-ink">{say("coachChat.waiting.title")}</h2>
          <p role="status" className="m-0 text-ink-2">
            {say(`coachChat.waiting.${unread ? "unread" : reason}`)}
          </p>
        </div>
        {unread ? null : (
          <span aria-hidden="true" className="rounded-chip bg-sunk px-2 text-xs text-ink-2">
            {count}
          </span>
        )}
      </div>
      {count === 0 ? null : (
        <ul className="m-0 max-h-66 list-none overflow-y-auto overscroll-contain p-0">
          {inFrame.map(({ submissionId, text, files }, index) => (
            <li
              key={submissionId}
              className="flex min-h-11 flex-col justify-center gap-0.5 border-t border-line py-1.75 pr-1 pl-4"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-sm text-ink-2">
                  {[text, ...files].filter((part) => part !== "").join(" · ")}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  data-usage="chat.waiting-messages.remove"
                  aria-label={say("coachChat.waiting.removeLabel", { number: index + 1 })}
                  onClick={() => actions?.remove(submissionId)}
                >
                  {say("coachChat.waiting.remove")}
                </Button>
              </div>
              {chat.actions[`remove:${submissionId}`] === undefined ? null : (
                <p role="alert" className="m-0 text-xs text-danger">
                  {say("coachChat.waiting.removeFailed")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
