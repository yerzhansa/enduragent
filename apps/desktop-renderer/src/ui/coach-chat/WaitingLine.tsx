import type { WaitingCard } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { useEnduragentStore } from "../../state/store";

export function WaitingLine(props: {
  readonly onReview: (card: WaitingCard) => void;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const cards = useEnduragentStore((state) => state.coachChat.state?.waitingCards);
  const unread = useEnduragentStore((state) => state.coachChat.state?.unread);
  const [oldest] = cards ?? [];
  const notCounted = unread?.includes("waiting-cards") ?? false;
  if (cards === undefined || (oldest === undefined && !notCounted)) return null;
  const count = cards.length;
  return (
    <div
      role="region"
      aria-label={say("coachChat.waitingLine.region")}
      className="border-b border-line bg-surface-2 px-6 max-md:px-4"
    >
      <div className="mx-auto flex min-h-9 max-w-180 items-center gap-1.5 text-xs text-ink">
        {oldest === undefined || notCounted ? (
          <span role="status">{say("coachChat.waitingLine.unread")}</span>
        ) : (
          <>
            <span className="font-medium">{say("coachChat.waitingLine.count", { count })}</span>
            <span aria-hidden="true" className="text-ink-2">
              ·
            </span>
            <button
              type="button"
              data-usage="chat.waiting-cards.review"
              aria-label={say("coachChat.waitingLine.reviewLabel", { count })}
              onClick={() => props.onReview(oldest)}
              className="-ml-1 h-6 shrink-0 rounded-ctl border border-transparent px-1 font-medium text-brand outline-none hover:bg-sunk focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
            >
              {say("coachChat.waitingLine.review")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
