import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useCallback, useRef, type ReactElement } from "react";
import { useEnduragentStore } from "../../state/store";
import { Composer } from "./Composer";
import { Conversation, type ConversationHandle } from "./Conversation";
import { NoticePlace } from "./NoticePlace";
import { PlanCreationProvider } from "./plan-creation/FlowCard";
import { WaitingLine } from "./WaitingLine";

export function ChatView(): ReactElement {
  const { say } = usePhrasebook();
  const conversation = useRef<ConversationHandle>(null);
  const hasPlan = useEnduragentStore((state) => state.coachChat.state?.plan?.active != null);
  const calendar = useEnduragentStore((state) => state.calendarActions);
  const showNewest = useCallback(() => conversation.current?.follow(), []);
  return (
    <section
      aria-label={say("coachChat.title")}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg"
    >
      <header
        data-page-header=""
        className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-line px-6 max-md:px-4"
      >
        <h1 className="m-0 text-sm font-semibold">{say("coachChat.title")}</h1>
        {hasPlan ? (
          <div data-page-header-actions="">
            <Button
              variant="ghost"
              size="xs"
              data-usage="chat.open-calendar"
              onClick={() => calendar?.openThisWeek()}
            >
              {say("coachChat.openCalendar")}
            </Button>
          </div>
        ) : null}
      </header>
      <WaitingLine onReview={(card) => conversation.current?.review(card)} />
      <main aria-label={say("coachChat.title")} className="flex min-h-0 flex-1 flex-col">
        <PlanCreationProvider>
          <Conversation handle={conversation} />
          <div className="shrink-0 px-6 max-md:px-4">
            <div className="mx-auto flex max-w-180 flex-col pb-3.5">
              <NoticePlace />
              <Composer onNewest={showNewest} />
              <p className="mt-2 mb-0 text-center text-xs text-ink-2 max-md:hidden">
                {say(hasPlan ? "coachChat.confirmation" : "coachChat.disclaimer")}
              </p>
            </div>
          </div>
        </PlanCreationProvider>
      </main>
    </section>
  );
}
