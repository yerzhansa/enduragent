import type { WaitingCard } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn } from "@enduragent/ui";
import { LoaderCircle } from "lucide-react";
import {
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { addDays } from "../../calendar/dates";
import {
  chatRows,
  dateKeyOf,
  keepRows,
  PLAN_CREATION_ROW,
  rowOfCard,
  rowSource,
  type ChatRow,
  type ChatWeek,
  type ShownRows,
} from "../../coach-chat/rows";
import { rendererPlatformProjection } from "../../platform-copy";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText } from "../calendar/calendar-text";
import { FloatingPillButton, TimelineDivider, TimelineStatus } from "../kit-next/timeline";
import { CoachSetupReceipt } from "../onboarding/CoachSetupTimeline";
import { usePlanDate } from "../plan-date";
import { Entry, Exchange, savedExchange } from "./Messages";
import { DraftNotice } from "./plan-creation/DraftNotice";
import { FlowCard } from "./plan-creation/FlowCard";
import { LogViewContext } from "./plan-creation/parts";
import { PlanChangeCard } from "./plan-change/PlanChangeCard";
import { keepScroll, type ConversationScroll } from "./scroll";
import { SetupCard } from "./SetupCard";
import { StarterPrompts } from "./StarterPrompts";
import { WorkoutCard } from "./workout/WorkoutCard";
import { moveFocus } from "../focus-landing";

const NO_ROWS: readonly ChatRow[] = [];

const isMessage = (row: ChatRow): boolean =>
  row.kind === "entry" || row.kind === "reply" || row.kind === "stopped" || row.kind === "waiting";

function WeekDivider({ week }: { readonly week: ChatWeek }): ReactElement {
  const { say } = usePhrasebook();
  const range = useCalendarText().weekRange(week.start, week.end);
  switch (week.plan) {
    case "unread":
      return <TimelineDivider variant="week" label={range} />;
    case "before":
      return (
        <TimelineDivider
          variant="week"
          label={range}
          detail={say("coachChat.history.beforePlan")}
        />
      );
    case "none":
      return (
        <TimelineDivider variant="week" label={range} detail={say("coachChat.history.noPlan")} />
      );
    default: {
      const label = say("coachChat.history.trainingWeek", { week: week.plan.week, range });
      return <TimelineDivider variant="week" label={label} detail={week.plan.name} />;
    }
  }
}

function DayDivider({ day }: { readonly day: string }): ReactElement {
  const { say } = usePhrasebook();
  const planDate = usePlanDate();
  const { weekdayDayMonth } = useCalendarText();
  const today = useEnduragentStore((state) => dateKeyOf(state.coachChat.state?.today ?? day));
  const key = dateKeyOf(day);
  const date = weekdayDayMonth(key);
  const label =
    key === today
      ? say("coachChat.history.today", { date })
      : key === addDays(today, -1)
        ? say("coachChat.history.yesterday", { date })
        : planDate(day, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return <TimelineDivider variant="day" label={label} />;
}

function RowContent({ row }: { readonly row: ChatRow }): ReactElement | null {
  switch (row.kind) {
    case "week":
      return <WeekDivider week={row.week} />;
    case "day":
      return <DayDivider day={row.day} />;
    case "entry":
      return savedExchange(row.item) === null ? (
        <Entry item={row.item} />
      ) : (
        <Exchange item={row.item} live={null} />
      );
    case "stopped":
    case "reply":
      return <Exchange item={row.item} live={row.kind} />;
    case "waiting":
      return <Exchange item={null} live="waiting" />;
    case "workout":
      return <WorkoutCard />;
    case "plan-change":
      return <PlanChangeCard changeId={row.changeId} />;
    case "setup":
      return <CoachSetupReceipt receipt={row.receipt} />;
  }
}

const ROW = "grid min-w-0 gap-7 not-empty:pt-7";

const Rows = memo(function Rows({ rows, keys }: ShownRows): ReactElement {
  return (
    <>
      {rows.map((row, index) => (
        <div
          key={keys[index]}
          data-row={row.key}
          data-divider={row.kind === "week" || row.kind === "day" ? "" : undefined}
          className={ROW}
        >
          <RowContent row={row} />
        </div>
      ))}
    </>
  );
});

function Top(props: { readonly firstDay: string | undefined }): ReactElement {
  const { say } = usePhrasebook();
  const planDate = usePlanDate();
  const migration = useEnduragentStore((state) => state.coachChat.state?.migration);
  const today = useEnduragentStore((state) => state.coachChat.state?.today);
  const reachedStart = useEnduragentStore((state) => state.coachChat.state?.reachedStart);
  const older = useEnduragentStore((state) => state.coachChat.older);
  const setupCard = useEnduragentStore((state) => coachSetup(state).setupCard !== null);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  const retryLabel = say("coachChat.history.retry");
  const start = props.firstDay ?? (setupCard ? today : undefined);
  return (
    <div data-divider="" className="grid gap-row not-empty:pt-7">
      {migration === "moving" ? (
        <TimelineStatus state={{ kind: "loading", label: say("coachChat.history.moving") }} />
      ) : null}
      {migration === "failed" ? (
        <TimelineStatus
          state={{
            kind: "failed",
            label: say("coachChat.history.notMoved"),
            retryLabel,
            onRetry: () => actions?.moveOldMessages(),
          }}
        />
      ) : null}
      {older === "failed" ? (
        <TimelineStatus
          state={{
            kind: "failed",
            label: say("coachChat.history.failure"),
            retryLabel,
            onRetry: () => void actions?.loadOlder(),
          }}
        />
      ) : reachedStart === false ? (
        <TimelineStatus state={{ kind: "loading", label: say("coachChat.history.loading") }} />
      ) : start === undefined || migration !== "ready" ? null : (
        <TimelineStatus
          state={{ kind: "start", title: say("coachChat.history.start"), date: planDate(start) }}
        />
      )}
    </div>
  );
}

function NotOpen(): ReactElement {
  const { say } = usePhrasebook();
  const link = useEnduragentStore((state) => state.coachChat.link);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  if (link !== "failed" && link !== "wrong-version") {
    return (
      <p
        role="status"
        className="m-0 flex items-center justify-center gap-2 pt-7 text-sm text-ink-2"
      >
        <LoaderCircle
          aria-hidden="true"
          className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
        />
        {say("coachChat.loading")}
      </p>
    );
  }
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 pt-7 text-center text-xs text-ink-2"
    >
      {link === "failed" ? (
        <>
          <span>{say("coachChat.history.failure")}</span>
          <Button
            variant="outline"
            size="xs"
            data-usage="chat.retry-open"
            onClick={() => actions?.open()}
          >
            {say("coachChat.history.retry")}
          </Button>
        </>
      ) : (
        say("coachChat.wrongVersion", { product: "Enduragent" })
      )}
    </div>
  );
}

export interface ConversationHandle {
  follow(): void;
  review(card: WaitingCard): void;
}

export function Conversation(props: { readonly handle: Ref<ConversationHandle> }): ReactElement {
  const { say } = usePhrasebook();
  const view = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const scroll = useRef<ConversationScroll | null>(null);
  const shownRows = useRef<readonly ChatRow[] | null>(null);
  const [following, setFollowing] = useState(true);
  const [jump, setJump] = useState(false);
  const source = useEnduragentStore(useShallow((state) => rowSource(state.coachChat)));
  const receipts = useEnduragentStore((state) => coachSetup(state).receipts);
  const kept = useRef<ReadonlyMap<string, string>>(new Map());
  const shown = useMemo(
    () =>
      keepRows(
        source === null
          ? NO_ROWS
          : chatRows(source, rendererPlatformProjection().firstDayOfWeek, receipts),
        kept.current,
      ),
    [source, receipts],
  );
  const { rows } = shown;
  const anythingSent = rows.some(({ kind }) => kind !== "setup");

  useEffect(() => {
    if (view.current === null || content.current === null) return;
    const kept = keepScroll({
      view: view.current,
      content: content.current,
      following: setFollowing,
      jump: setJump,
      choosingAi: () => content.current?.querySelector("[data-setup-panel]") != null,
      nearTop: () => {
        const { coachChat, coachChatActions } = useEnduragentStore.getState();
        if (coachChat.older === "idle" && coachChat.state?.reachedStart === false) {
          void coachChatActions?.loadOlder();
        }
      },
    });
    scroll.current = kept;
    return () => kept.stop();
  }, []);

  const logView = useMemo(
    () => ({
      jumpShown: jump,
      bringIntoView: (element: Element) => scroll.current?.bringIntoView(element),
    }),
    [jump],
  );

  const rowNamed = (name: string): Element | null =>
    content.current?.querySelector(`[data-row="${CSS.escape(name)}"]`) ?? null;

  useEffect(() => {
    kept.current = shown.names;
  }, [shown]);

  useEffect(() => {
    const before = shownRows.current;
    shownRows.current = rows;
    const newest = rows.filter(isMessage).at(-1);
    const creationBelow = useEnduragentStore.getState().coachChat.state?.plan?.creation != null;
    const row =
      creationBelow &&
      before !== null &&
      before !== NO_ROWS &&
      newest !== undefined &&
      !before.some(({ key }) => key === newest.key)
        ? rowNamed(newest.key)
        : null;
    if (row === null) scroll.current?.check();
    else scroll.current?.reveal(row);
  }, [rows]);

  useImperativeHandle(
    props.handle,
    () => {
      const review = async (card: WaitingCard): Promise<void> => {
        const pressed = document.activeElement;
        const { coachChat, coachChatActions } = useEnduragentStore.getState();
        if (coachChat.state === null) return;
        const name = rowOfCard(card, coachChat.state);
        if (rowNamed(name) === null && card.seq !== null) {
          await coachChatActions?.loadTo(card.seq);
          flushSync(() => undefined);
        }
        const row = rowNamed(name);
        if (row === null) return;
        scroll.current?.show(row);
        moveFocus(
          row.querySelector<HTMLElement>("h3[tabindex]"),
          { landing: true, pressedIn: pressed },
          { preventScroll: true },
        );
      };
      return { follow: () => scroll.current?.follow(), review: (card) => void review(card) };
    },
    [],
  );

  return (
    <div className="group/conversation relative flex min-h-0 flex-1 flex-col">
      <div
        ref={view}
        role="log"
        tabIndex={0}
        aria-label={say("coachChat.conversation")}
        aria-live={source === null || !following ? "off" : "polite"}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto px-6 outline-none [overflow-anchor:none] [scrollbar-width:none] focus-visible:inset-ring-2 focus-visible:inset-ring-ring/50 group-has-data-[chat-notice=draft]/conversation:scroll-pb-36 data-focus-hold:focus-visible:inset-ring-0 max-md:px-4",
          jump &&
            "[mask-image:linear-gradient(to_bottom,var(--ink)_calc(100%-72px),transparent_calc(100%-48px))]",
        )}
      >
        <div className={cn("flex min-h-full flex-col", anythingSent && "justify-end")}>
          <div
            ref={content}
            className={cn("mx-auto w-full max-w-180 pb-5", !anythingSent && "pt-1")}
          >
            {source === null ? (
              <NotOpen />
            ) : (
              <>
                <Top firstDay={source.items[0]?.localDay} />
                <Rows {...shown} />
                <div data-row={PLAN_CREATION_ROW} className={ROW}>
                  <LogViewContext value={logView}>
                    <FlowCard />
                  </LogViewContext>
                </div>
                <div className={ROW}>
                  <SetupCard />
                </div>
                <div className={ROW}>
                  <StarterPrompts />
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col">
        {jump ? (
          <div className="flex h-18 items-end justify-center pb-2 group-has-data-[chat-notice=draft]/conversation:bg-[linear-gradient(to_bottom,transparent,var(--bg)_24px)]">
            <FloatingPillButton
              className="pointer-events-auto"
              data-usage="chat.jump-to-latest"
              onClick={() => scroll.current?.follow()}
            >
              {say("coachChat.jumpToLatest")}
            </FloatingPillButton>
          </div>
        ) : null}
        <DraftNotice log={view} />
      </div>
    </div>
  );
}
