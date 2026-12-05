import { findTimelineSearchMatches } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@enduragent/ui";
import { CalendarDays, Search } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { localTodayDateKey, weekdayOrder } from "../../calendar/dates";
import {
  createJumpToDateController,
  type JumpToDateController,
  type JumpToDateView,
} from "../../chat/jump-to-date";
import {
  createTimelineSearchController,
  type TimelineSearchController,
  type TimelineSearchView,
} from "../../chat/timeline-search";
import { rendererPlatformProjection } from "../../platform-copy";
import type { ChatActions, ChatTranscriptItemView } from "../../state/chat-slice";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText } from "../calendar/calendar-text";
import { FindBar, MonthGrid } from "../kit-next/timeline-navigation";
import { TimelineStatus } from "../kit-next/timeline";
import { usePlanDate } from "../plan-date";
import type { TimelineSearchMarks } from "./search-marks";

type RevealTarget =
  | { readonly kind: "match"; readonly seq: number; readonly requested: boolean }
  | { readonly kind: "day"; readonly day: string; readonly requested: boolean };

export interface TimelineNavigation {
  readonly search: TimelineSearchView;
  readonly searchController: TimelineSearchController;
  readonly openSearch: () => void;
  readonly jump: JumpToDateView;
  readonly jumpController: JumpToDateController;
  readonly marks: TimelineSearchMarks;
  readonly inputRef: RefObject<HTMLInputElement | null>;
}

const NO_TERMS: readonly string[] = Object.freeze([]);

const CLOSED_SEARCH: TimelineSearchView = {
  open: false,
  query: "",
  terms: NO_TERMS,
  status: "idle",
  total: 0,
  index: null,
  current: null,
  focus: 0,
};

function currentMonth(): string {
  const today = String(localTodayDateKey());
  return `${today.slice(0, 4)}-${today.slice(4, 6)}`;
}

function matchRowId(
  timeline: readonly ChatTranscriptItemView[],
  seq: number | null,
  terms: readonly string[],
): string | null {
  if (seq === null) return null;
  const rows = timeline.flatMap((item) =>
    item.kind === "message" && item.message.seq === seq ? [item.message] : [],
  );
  const athlete = rows.find(
    (row) =>
      row.role === "athlete" && findTimelineSearchMatches(row.text, terms, "phrase").length > 0,
  );
  return (athlete ?? rows.find((row) => row.role !== "athlete") ?? rows[0])?.id ?? null;
}

function revealedElement(root: HTMLElement, target: RevealTarget): HTMLElement | null {
  if (target.kind === "match") {
    const row = `[data-timeline-seq="${target.seq}"]`;
    return (
      root.querySelector<HTMLElement>(`${row} mark[data-current]`) ??
      root.querySelector<HTMLElement>(row)
    );
  }
  const dividers = root.querySelectorAll<HTMLElement>("[data-timeline-day]");
  return [...dividers].find((divider) => (divider.dataset.timelineDay ?? "") >= target.day) ?? null;
}

function scrollToTarget(root: HTMLElement, element: HTMLElement, target: RevealTarget): void {
  const box = element.getBoundingClientRect();
  const frame = root.getBoundingClientRect();
  if (target.kind === "match") {
    root.scrollTop += box.top - frame.top - Math.max(0, (root.clientHeight - box.height) / 2);
    return;
  }
  const padding = Number.parseFloat(getComputedStyle(root).paddingTop);
  root.scrollTop += box.top - frame.top - (Number.isFinite(padding) ? padding : 0);
}

function unavailable(): Promise<never> {
  return Promise.reject(new Error("coach conversation unavailable"));
}

export function useTimelineNavigation(
  conversation: RefObject<HTMLElement | null>,
): TimelineNavigation {
  const actions = useEnduragentStore((state) => state.chatActions);
  const activeView = useEnduragentStore((state) => state.activeView);
  const timeline = useEnduragentStore((state) => state.chat.timeline);
  const hydrationRevision = useEnduragentStore((state) => state.chat.hydrationRevision);
  const hydrationStatus = useEnduragentStore((state) => state.chat.hydrationStatus);
  const actionsRef = useRef<ChatActions | null>(actions);
  const pending = useRef<RevealTarget | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [revealRequest, setRevealRequest] = useState(0);
  const [search, setSearch] = useState(CLOSED_SEARCH);
  const [marked, setMarked] = useState(NO_TERMS);
  const [jump, setJump] = useState<JumpToDateView>({ open: false });

  useLayoutEffect(() => {
    actionsRef.current = actions;
  }, [actions]);

  const [controllers] = useState(() => {
    const request = (target: RevealTarget): void => {
      const root = conversation.current;
      const loaded =
        root !== null &&
        (target.kind === "match"
          ? root.querySelector(`[data-timeline-seq="${target.seq}"]`) !== null
          : root.querySelector(`[data-timeline-day="${target.day}"]`) !== null);
      pending.current = { ...target, requested: !loaded };
      if (!loaded) {
        actionsRef.current?.loadTimelineWindow(
          target.kind === "match"
            ? { kind: "around", seq: target.seq }
            : { kind: "day", localDay: target.day },
        );
      }
      setRevealRequest((count) => count + 1);
    };
    const searchController = createTimelineSearchController({
      search: (query) => actionsRef.current?.searchTimeline(query) ?? unavailable(),
      reveal: (match) => request({ kind: "match", seq: match.seq, requested: false }),
      publish: (view) => {
        setSearch(view);
        if (
          !view.open ||
          view.terms.length === 0 ||
          view.status === "failed" ||
          (view.status === "ready" && view.total === 0)
        ) {
          setMarked(NO_TERMS);
        } else if (view.status === "ready") {
          setMarked(view.terms);
        }
      },
    });
    const jumpController = createJumpToDateController({
      listDays: (month) => actionsRef.current?.listTimelineDays(month) ?? unavailable(),
      jump: (day) => request({ kind: "day", day, requested: false }),
      publish: setJump,
      currentMonth,
      firstDayOfWeek: () => rendererPlatformProjection().firstDayOfWeek,
    });
    return { searchController, jumpController };
  });
  const { searchController, jumpController } = controllers;

  useEffect(
    () => () => {
      searchController.dispose();
      jumpController.dispose();
    },
    [searchController, jumpController],
  );

  const [openSearch] = useState(() => (): void => {
    const focused = document.activeElement;
    if (inputRef.current === null || focused !== inputRef.current) {
      returnFocus.current = focused instanceof HTMLElement ? focused : null;
    }
    searchController.open();
  });

  useEffect(() => {
    if (activeView !== "chat") return;
    const mac = rendererPlatformProjection().platform !== "win32";
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() !== "f" || event.altKey || event.shiftKey) return;
      if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      openSearch();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeView, openSearch]);

  const wasOpen = useRef(false);
  useEffect(() => {
    if (search.open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (wasOpen.current) {
      const target = returnFocus.current;
      returnFocus.current = null;
      if (target?.isConnected === true) target.focus();
    }
    wasOpen.current = search.open;
  }, [search.open, search.focus]);

  const currentSeq = search.current?.seq ?? null;
  const currentRowId = useMemo(
    () => matchRowId(timeline, currentSeq, marked),
    [timeline, currentSeq, marked],
  );
  const marks = useMemo(() => ({ terms: marked, currentRowId }), [marked, currentRowId]);

  useLayoutEffect(() => {
    const target = pending.current;
    const root = conversation.current;
    if (target === null || root === null) return;
    const element = revealedElement(root, target);
    if (element !== null) {
      pending.current = null;
      scrollToTarget(root, element, target);
      return;
    }
    if (target.requested && hydrationStatus === "loading") return;
    pending.current = null;
    if (target.kind === "day") root.scrollTop = root.scrollHeight;
  }, [conversation, revealRequest, hydrationRevision, hydrationStatus, marks]);

  return { search, searchController, openSearch, jump, jumpController, marks, inputRef };
}

export function CoachFindBar(props: {
  readonly navigation: TimelineNavigation;
}): ReactElement | null {
  const { say, format } = usePhrasebook();
  const { search, searchController, inputRef } = props.navigation;
  if (!search.open) return null;
  const ready = search.status === "ready";
  const count =
    search.status === "failed"
      ? say("chat.search.failed")
      : !ready
        ? ""
        : search.total === 0
          ? say("chat.search.none")
          : say("chat.search.count", {
              index: format.number((search.index ?? search.total - 1) + 1),
              total: format.number(search.total),
            });
  return (
    <FindBar
      className="row-start-2 max-md:px-4"
      label={say("chat.search.field")}
      placeholder={say("chat.search.placeholder")}
      value={search.query}
      onValueChange={(query) => searchController.setQuery(query)}
      count={count}
      previousLabel={say("chat.search.previous")}
      nextLabel={say("chat.search.next")}
      onPrevious={() => searchController.previous()}
      onNext={() => searchController.next()}
      navigationDisabled={!ready || search.total === 0}
      doneLabel={say("chat.search.done")}
      onDone={() => searchController.close()}
      inputRef={inputRef}
    />
  );
}

function JumpToDateContent(props: { readonly navigation: TimelineNavigation }): ReactElement {
  const { say, format } = usePhrasebook();
  const planDate = usePlanDate();
  const text = useCalendarText();
  const { jump, jumpController } = props.navigation;
  if (!jump.open || jump.status !== "ready") {
    const month = jump.open ? jump.month : null;
    return (
      <TimelineStatus
        className="py-2"
        state={
          jump.open && jump.status === "failed" && month !== null
            ? {
                kind: "failed",
                label: say("chat.jump.failed"),
                retryLabel: say("chat.history.retry"),
                onRetry: () => jumpController.showMonth(month),
              }
            : { kind: "loading", label: say("chat.jump.loading") }
        }
      />
    );
  }
  const { grid } = jump;
  const { previousMonth, nextMonth } = grid;
  return (
    <MonthGrid
      title={format.date(new Date(`${grid.month}-01T00:00:00.000Z`), {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })}
      weekdays={weekdayOrder(rendererPlatformProjection().firstDayOfWeek).map((day) =>
        text.weekday(day),
      )}
      leadingDays={grid.leadingDays}
      days={grid.days.map((day) => {
        const date = planDate(day.key, { day: "numeric", month: "long" });
        const today = day.key === grid.today;
        return {
          key: day.key,
          label: format.number(day.day, { useGrouping: false }),
          accessibleLabel: day.marked
            ? say(today ? "chat.jump.withMessagesToday" : "chat.jump.withMessages", { date })
            : today
              ? say("chat.jump.today", { date })
              : date,
          marked: day.marked,
          disabled: day.disabled,
        };
      })}
      {...(jump.selected === null ? {} : { selectedKey: jump.selected })}
      todayKey={grid.today}
      onSelect={(key) => jumpController.pick(key)}
      previousLabel={say("chat.jump.previousMonth")}
      nextLabel={say("chat.jump.nextMonth")}
      {...(previousMonth === null
        ? {}
        : { onPrevious: () => jumpController.showMonth(previousMonth) })}
      {...(nextMonth === null ? {} : { onNext: () => jumpController.showMonth(nextMonth) })}
      footer={say("chat.jump.footer")}
    />
  );
}

export function TimelineNavigationActions(props: {
  readonly navigation: TimelineNavigation;
}): ReactElement {
  const { say } = usePhrasebook();
  const { navigation } = props;
  const shortcut = rendererPlatformProjection().platform === "win32" ? "Ctrl+F" : "⌘F";
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={say("chat.search.open")}
        title={say("chat.search.openHint", { shortcut })}
        data-timeline-search-open=""
        onClick={navigation.openSearch}
      >
        <Search />
      </Button>
      <Popover
        open={navigation.jump.open}
        onOpenChange={(open) => {
          if (open) navigation.jumpController.open();
          else navigation.jumpController.close();
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={say("chat.jump.open")}
              title={say("chat.jump.open")}
            />
          }
        >
          <CalendarDays />
        </PopoverTrigger>
        <PopoverContent
          side="bottom"
          align="end"
          aria-label={say("chat.jump.open")}
          className="w-[296px] gap-0 border-line bg-surface p-3 text-ink"
        >
          <JumpToDateContent navigation={navigation} />
        </PopoverContent>
      </Popover>
      <span aria-hidden="true" className="block h-5 w-px bg-line" />
    </>
  );
}
