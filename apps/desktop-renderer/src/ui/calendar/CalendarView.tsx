import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn } from "@enduragent/ui";
import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { moveFocus } from "../focus-landing";
import { Page } from "../Page";
import {
  calendarRows,
  currentWeek,
  intervalsChanges,
  customDateKey,
  rangeDates,
  type CalendarRange,
  type CustomWorkoutsShown,
  type PlanCalendarRead,
} from "../../calendar/grid";
import type { WorkoutCardState } from "../../calendar/workout-card-controller";
import { rendererPlatformProjection } from "../../platform-copy";
import type { CustomTileMark } from "../../state/calendar-custom-workout-slice";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import { openFtpFrom } from "../../activity-review/ask-and-open";
import { firstApproval, replaceWaiting, weekApprovals } from "../../calendar/approval";
import { FtpSheet } from "../activity-review/FtpSheet";
import { ApproveSheet } from "./ApproveSheet";
import { beingApproved, sheetView, type SheetView } from "./approve-view";
import type { CustomWorkout, PlanCalendarWorkout } from "@enduragent/coach-contract";
import { CalendarGrid } from "./CalendarGrid";
import { ChangeSheet } from "./ChangeSheet";
import { CleanupBanner } from "./CleanupBanner";
import { NoPlanText } from "./NoPlanText";
import { PlanDetailsSheet } from "./PlanDetailsSheet";
import { firstDropDay, movePreview } from "../../calendar/move";
import { startMoveBy } from "../../calendar/move-origin";
import { detailsEnding } from "../../calendar/details-controller";
import { customBusy, sheetWorkout } from "../../calendar/custom-workout-controller";
import { FirstWeeksBanner, ReplaceWaitingBanner, WeekReadyBanner } from "./WeekReadyBanner";
import { KeepingEasyBanner } from "./KeepingEasyBanner";
import { SeasonStrip } from "./SeasonStrip";
import {
  DOCK_BREAKPOINT,
  dockClass,
  dockedSheet,
  fillsPage,
  FTP_SHEET_PLACE,
  type DockedSheet,
} from "./sheet-frame";
import { WorkoutSheet } from "./WorkoutSheet";
import { CustomWorkoutSheet } from "./CustomWorkoutSheet";
import { MoveLayer, movingView, useLandingMove, useMovePaging } from "./move-layer";
import { useCalendarText } from "./calendar-text";

function useSubtitle(read: PlanCalendarRead | null): string | undefined {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  if (read === null) return undefined;
  const plan = read.plan;
  if (plan === null) return say("plan.calendar.subtitle.noPlan");
  if (read.todayDateKey < plan.startDateKey) {
    return say("plan.calendar.subtitle.starts", {
      name: plan.name,
      date: text.weekdayDayMonth(plan.startDateKey),
    });
  }
  const week = currentWeek(read);
  if (week === null) return say("plan.calendar.subtitle.ended", { name: plan.name });
  return plan.phase === null
    ? say("plan.calendar.subtitle.week", {
        name: plan.name,
        week: week.index,
        total: plan.totalWeeks,
      })
    : say("plan.calendar.subtitle.weekPhase", {
        name: plan.name,
        week: week.index,
        total: plan.totalWeeks,
        phase: plan.phase,
      });
}

function NoPlanCard(props: { readonly read: PlanCalendarRead }): ReactElement {
  const { say } = usePhrasebook();
  const setActiveView = useEnduragentStore((state) => state.setActiveView);
  const coachChatActions = useEnduragentStore((state) => state.coachChatActions);
  const start = (): void => {
    setActiveView("chat");
    coachChatActions?.startPlanCreation();
  };
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-line bg-surface px-5 py-4.5">
      <div className="flex max-w-xl flex-col gap-1">
        <NoPlanText ended={props.read.endedPlan} />
      </div>
      <Button type="button" data-usage="calendar.no-plan.start" onClick={start}>
        {say("plan.calendar.noPlan.start")}
      </Button>
    </section>
  );
}

function RefreshFailed(props: { readonly onRetry: () => void }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <div
      className="flex flex-wrap items-center gap-2.5 rounded-card border border-warn bg-warn/10 px-3.5 py-2.5 text-sm"
      role="status"
    >
      <TriangleAlert className="size-4 text-warn" aria-hidden="true" />
      <span>{say("plan.calendar.refreshFailed")}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-usage="calendar.refresh.retry"
        onClick={props.onRetry}
      >
        {say("plan.calendar.retry")}
      </Button>
    </div>
  );
}

function ApprovalLayer(props: {
  readonly read: PlanCalendarRead;
  readonly view: SheetView | null;
}): ReactElement | null {
  const sheet = useEnduragentStore((store) => store.calendarApproval);
  const actions = useEnduragentStore((store) => store.calendarApproveActions);
  const login = useEnduragentStore((store) => store.calendarSettings.startAtLogin);
  const settingsActions = useEnduragentStore((store) => store.calendarSettingsActions);
  const open = sheet.kind !== "closed";
  useEffect(() => {
    if (open) settingsActions?.load();
  }, [open, settingsActions]);
  const view = props.view;
  if (view === null) return null;
  return (
    <ApproveSheet
      pending={view.pending}
      phase={view.phase}
      replace={view.replace}
      startFtp={view.startFtp ?? null}
      connected={props.read.calendarConnected}
      login={login}
      onRemoveChanges={(remove) => actions?.setRemoveChanges(remove)}
      onApprove={() => actions?.approve()}
      onNotNow={() => actions?.notNow()}
      onConnect={() => actions?.connect()}
      onRetry={() => actions?.retry()}
      onSendByFeel={() => actions?.sendByFeel()}
      onLogin={(enabled) => settingsActions?.setStartAtLogin(enabled)}
    />
  );
}

function OldPlanCleanup(props: { readonly read: PlanCalendarRead }): ReactElement | null {
  const sheet = useEnduragentStore((store) => store.calendarApproval);
  const state = useEnduragentStore((store) => store.calendarCleanup);
  const actions = useEnduragentStore((store) => store.calendarCleanupActions);
  if (sheet.kind !== "closed" || state.kind === "hidden") return null;
  if (state.closed === "replaced" && replaceWaiting(props.read) !== null) return null;
  return <CleanupBanner state={state} onRetry={() => actions?.retry()} />;
}

function ChangesBanner(props: { readonly read: PlanCalendarRead }): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const counts = intervalsChanges(props.read);
  const total = counts.edited + counts.moved + counts.deleted;
  if (total === 0) return null;
  const parts = [
    counts.edited === 0 ? null : say("plan.calendar.changes.edited", { count: counts.edited }),
    counts.moved === 0 ? null : say("plan.calendar.changes.moved", { count: counts.moved }),
    counts.deleted === 0 ? null : say("plan.calendar.changes.deleted", { count: counts.deleted }),
  ].filter((part): part is string => part !== null);
  return (
    <div
      className="flex flex-wrap items-center gap-2.5 rounded-card border border-warn bg-warn/10 px-3.5 py-2.5 text-sm"
      role="status"
      data-intervals-changes={total}
    >
      <TriangleAlert className="size-4 text-warn" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <strong>
          {parts.length > 1
            ? say("plan.calendar.changes.leadSplit", { count: total })
            : say("plan.calendar.changes.lead", { count: total })}
        </strong>{" "}
        {parts.length > 1
          ? `${say("plan.calendar.changes.parts", { parts: text.names(parts) })} `
          : null}
        {say("plan.calendar.changes.body")}
      </span>
    </div>
  );
}

function ChangeLayer(props: { readonly read: PlanCalendarRead }): ReactElement | null {
  const sheet = useEnduragentStore((store) => store.calendarChange);
  const actions = useEnduragentStore((store) => store.calendarChangeActions);
  if (sheet.kind === "closed") return null;
  return (
    <ChangeSheet
      state={sheet}
      read={props.read}
      onKeep={() => actions?.keep()}
      onPutBack={() => actions?.putBack()}
      onClose={() => actions?.close()}
    />
  );
}

function DetailsLayer(props: { readonly read: PlanCalendarRead }): ReactElement | null {
  const state = useEnduragentStore((store) => store.calendarDetails);
  const actions = useEnduragentStore((store) => store.calendarDetailsActions);
  if (state.kind === "closed") return null;
  return (
    <PlanDetailsSheet
      state={state}
      read={props.read}
      onClose={() => actions?.close()}
      onReplace={() => actions?.replace()}
      onStartEnd={() => actions?.startEnd()}
      onRemoveChanges={(remove) => actions?.setRemoveChanges(remove)}
      onConfirmEnd={() => actions?.confirmEnd()}
      onCancelEnd={() => actions?.cancelEnd()}
    />
  );
}

function customList(custom: CustomWorkoutsShown | undefined) {
  return custom === undefined || custom.kind === "loading" ? [] : custom.workouts;
}

function CustomFailed(props: { readonly onRetry: () => void }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <div
      className="flex flex-wrap items-center gap-2.5 text-sm text-ink-2"
      role="status"
      data-custom-failed=""
    >
      <span>{say("plan.calendar.custom.loadFailed")}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-usage="calendar.custom-list.retry"
        onClick={props.onRetry}
      >
        {say("plan.calendar.retry")}
      </Button>
    </div>
  );
}

function markedEventId(
  custom: CustomWorkoutsShown | undefined,
  mark: CustomTileMark | null,
): number | null {
  if (mark === null) return null;
  const found = customList(custom).find(
    (workout) => customDateKey(workout) === mark.dateKey && workout.facts.name === mark.name,
  );
  return found?.eventId ?? null;
}

function offWeek(range: CalendarRange, workout: CustomWorkout): boolean {
  const { startDateKey, endDateKey } = rangeDates(range);
  const dateKey = customDateKey(workout);
  return dateKey < startDateKey || dateKey > endDateKey;
}

function CustomLayer(props: {
  readonly read: PlanCalendarRead;
  readonly range: CalendarRange;
  readonly custom: CustomWorkoutsShown | undefined;
}): ReactElement | null {
  const calendarActions = useEnduragentStore((store) => store.calendarActions);
  const state = useEnduragentStore((store) => store.calendarCustomWorkout);
  const actions = useEnduragentStore((store) => store.calendarCustomWorkoutActions);
  const open = state.kind === "open" ? state : null;
  const workout =
    open === null
      ? undefined
      : (customList(props.custom).find((entry) => entry.eventId === open.eventId) ??
        sheetWorkout(open));
  const gone = open !== null && props.custom?.kind === "read" && workout === undefined;
  useEffect(() => {
    if (gone) actions?.close();
  }, [gone, actions]);
  const shown = useRef<{ readonly selector: string; readonly removing: boolean } | null>(null);
  const openId = open?.eventId ?? null;
  const removing = open?.remove.kind === "removing";
  const dayKey = workout === undefined ? null : customDateKey(workout);
  useEffect(() => {
    const closed = openId === null ? shown.current : null;
    if (openId !== null && dayKey !== null) {
      shown.current = {
        selector: removing
          ? `[role="cell"][data-date-key="${dayKey}"]`
          : `[data-custom-event-id="${openId}"]`,
        removing,
      };
    }
    if (openId === null) shown.current = null;
    if (closed === null) return;
    moveFocus(
      document.querySelector<HTMLElement>(closed.selector) ??
        document.querySelector<HTMLElement>("[data-calendar-grid]"),
      { landing: closed.removing },
    );
  }, [openId, removing, dayKey]);
  if (open === null || workout === undefined) return null;
  return (
    <CustomWorkoutSheet
      key={workout.eventId}
      workout={workout}
      state={open}
      todayDateKey={props.read.todayDateKey}
      offWeek={offWeek(props.range, workout)}
      onGoToDay={(dateKey) => calendarActions?.showWeekOf(dateKey)}
      actions={actions}
    />
  );
}

function FtpLayer(): ReactElement {
  const state = useEnduragentStore((store) => store.ftpPanel);
  const actions = useEnduragentStore((store) => store.ftpActions);
  useEffect(() => {
    actions?.close();
    return () => actions?.close();
  }, [actions]);
  return <FtpSheet state={state} actions={actions} className={FTP_SHEET_PLACE} />;
}

function cardWorkout(read: PlanCalendarRead, card: WorkoutCardState): PlanCalendarWorkout | null {
  if (card.kind === "closed" || read.plan?.planId !== card.planId) return null;
  const workout = read.plan.workouts.find((entry) => entry.id === card.workoutId);
  return workout === undefined || workout.copy.kind === "changed-in-intervals" ? null : workout;
}

function WorkoutLayer(props: {
  readonly read: PlanCalendarRead;
  readonly workout: PlanCalendarWorkout | null;
  readonly onMove: (planId: string, workout: PlanCalendarWorkout, toDateKey: number) => void;
  readonly onClose: (workoutId: string) => void;
}): ReactElement | null {
  const state = useEnduragentStore((store) => store.calendarWorkout);
  const actions = useEnduragentStore((store) => store.calendarWorkoutActions);
  const ftpActions = useEnduragentStore((store) => store.ftpActions);
  const open = state.kind === "closed" ? null : state;
  const workout = props.workout;
  const gone = open !== null && workout === null;
  const { onClose } = props;
  useEffect(() => {
    if (gone && open !== null) onClose(open.workoutId);
  }, [gone, open, onClose]);
  if (open === null || workout === null) return null;
  const day = firstDropDay(props.read, workout);
  return (
    <>
      <WorkoutSheet
        key={workout.id}
        workout={workout}
        read={props.read}
        canMove={day !== null}
        onMove={() => {
          if (day !== null) props.onMove(open.planId, workout, day);
        }}
        onAsk={(draft) => actions?.askCoach(draft)}
        onOpenFtp={() => openFtpFrom("workout", ftpActions)}
        onClose={() => props.onClose(workout.id)}
      />
      <FtpLayer />
    </>
  );
}

function useReturnFocus(
  read: PlanCalendarRead | null,
  covered: boolean,
  moving: boolean,
): (workoutId: string, after?: PlanCalendarRead | null) => void {
  const target = useRef<{ readonly id: string; readonly after: PlanCalendarRead | null } | null>(
    null,
  );
  useEffect(() => {
    const pending = target.current;
    if (pending === null || read === null) return;
    if (moving) {
      target.current = { id: pending.id, after: read };
      return;
    }
    if (covered || pending.after === read) return;
    target.current = null;
    moveFocus(
      document.querySelector<HTMLElement>(`[data-workout-id="${pending.id}"]`) ??
        document.querySelector<HTMLElement>("[data-calendar-grid]"),
      { landing: true },
    );
  });
  return (workoutId, after = null) => {
    target.current = { id: workoutId, after };
  };
}

function WeekReady(props: {
  readonly read: PlanCalendarRead;
  readonly clear: () => boolean;
}): ReactElement | null {
  const sheet = useEnduragentStore((store) => store.calendarApproval);
  const actions = useEnduragentStore((store) => store.calendarApproveActions);
  const pending = weekApprovals(props.read)[0];
  const replacing = replaceWaiting(props.read);
  const first = firstApproval(props.read);
  if (sheet.kind !== "closed") return null;
  if (replacing !== null) {
    return (
      <ReplaceWaitingBanner
        replacing={replacing}
        onReview={() => {
          if (props.clear()) actions?.open({ kind: "first-weeks" });
        }}
      />
    );
  }
  if (first !== null) {
    return (
      <FirstWeeksBanner
        pending={first}
        ftpWatts={props.read.startFtp?.kind === "sets" ? props.read.startFtp.watts : null}
        onReview={() => {
          if (props.clear()) actions?.open({ kind: "first-weeks" });
        }}
      />
    );
  }
  if (pending === undefined) return null;
  return (
    <WeekReadyBanner
      pending={pending}
      onReview={() => {
        if (props.clear()) actions?.open(pending.scope);
      }}
    />
  );
}

const SHEET: Readonly<Record<DockedSheet, readonly string[]>> = {
  approve: ["[data-approve-sheet]"],
  workout: ["[data-workout-sheet]", "[data-custom-workout-sheet]"],
  change: ["[data-change-sheet]"],
  details: ["[data-plan-details]"],
  ftp: ["[data-ftp-sheet]"],
};

const DOCK_STEPS = Object.values(DOCK_BREAKPOINT);

function usePageWidth(): {
  readonly page: RefObject<HTMLElement | null>;
  readonly width: number | null;
} {
  const page = useRef<HTMLElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = page.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const pageWidth = entry.contentRect.width;
      setWidth(Math.max(0, ...DOCK_STEPS.filter((step) => step <= pageWidth)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { page, width };
}

function usePausedStepper(
  page: RefObject<HTMLElement | null>,
  docked: DockedSheet | null,
  paused: boolean,
): RefObject<HTMLDivElement | null> {
  const stepper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!paused || docked === null) return;
    if (stepper.current?.contains(document.activeElement) !== true) return;
    const heading = SHEET[docked].map((sheet) => `${sheet} h2[tabindex="-1"]`).join(", ");
    moveFocus(page.current?.querySelector<HTMLElement>(heading) ?? null, {
      leaving: stepper.current,
    });
  }, [page, docked, paused]);
  return stepper;
}

export function CalendarView(): ReactElement {
  const { say } = usePhrasebook();
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => moveFocus(title.current), []);
  const state = useEnduragentStore((store) => store.calendar);
  const actions = useEnduragentStore((store) => store.calendarActions);
  const reviewActions = useEnduragentStore((store) => store.activityReviewActions);
  const approval = useEnduragentStore((store) => store.calendarApproval);
  const change = useEnduragentStore((store) => store.calendarChange);
  const changeActions = useEnduragentStore((store) => store.calendarChangeActions);
  const move = useEnduragentStore((store) => store.calendarMove);
  const details = useEnduragentStore((store) => store.calendarDetails);
  const detailsActions = useEnduragentStore((store) => store.calendarDetailsActions);
  const moveActions = useEnduragentStore((store) => store.calendarMoveActions);
  const workoutCard = useEnduragentStore((store) => store.calendarWorkout);
  const workoutActions = useEnduragentStore((store) => store.calendarWorkoutActions);
  const ftpOpen = useEnduragentStore((store) => store.ftpPanel.open);
  const customSheet = useEnduragentStore((store) => store.calendarCustomWorkout);
  const customActions = useEnduragentStore((store) => store.calendarCustomWorkoutActions);
  const customMark = useEnduragentStore((store) => store.calendarCustomMark);
  const read = state.kind === "ready" ? state.read : null;
  const sheetsClosed =
    change.kind === "closed" &&
    move.kind === "closed" &&
    details.kind === "closed" &&
    workoutCard.kind === "closed" &&
    customSheet.kind === "closed";
  const returnFocus = useReturnFocus(
    read,
    !sheetsClosed || approval.kind !== "closed",
    move.kind === "moving",
  );
  const landing = useLandingMove(read, move);
  const paging = useMovePaging(state.kind === "ready" ? state.range : null, move, actions);
  const locked =
    change.kind === "working" ||
    detailsEnding(details) ||
    move.kind === "moving" ||
    customBusy(customSheet);
  const clearSheets = (keep: "card" | "move" | "change" | "details" | "approve"): boolean => {
    if (locked) return false;
    customActions?.close();
    if (keep !== "card") workoutActions?.close();
    if (keep !== "move") moveActions?.cancel();
    if (keep !== "change") changeActions?.close();
    if (keep !== "details") detailsActions?.close();
    return true;
  };
  const changeWorkoutId =
    change.kind === "closed"
      ? null
      : "detail" in change
        ? change.detail.planWorkoutId
        : change.planWorkoutId;
  const approveView = read !== null && sheetsClosed ? sheetView(read, approval) : null;
  const shownWorkout = read === null ? null : cardWorkout(read, workoutCard);
  const docked = dockedSheet({
    approve: approveView !== null,
    workout: shownWorkout !== null,
    custom: customSheet.kind === "open",
    ftp: ftpOpen,
    change: read !== null && change.kind !== "closed",
    details: read !== null && details.kind !== "closed",
  });
  const pageWidth = usePageWidth();
  const paused = pageWidth.width !== null && fillsPage(docked, pageWidth.width);
  const stepperRef = usePausedStepper(pageWidth.page, docked, paused);
  const subtitle = useSubtitle(read);
  const firstDay = rendererPlatformProjection().firstDayOfWeek;
  const stepper = (
    <div ref={stepperRef} className="flex shrink-0 flex-nowrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="icon"
        data-usage="calendar.week.previous"
        aria-label={say("plan.calendar.previous")}
        disabled={paused}
        onClick={() => {
          paging.athleteNavigates();
          actions?.previous();
        }}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="outline"
        data-usage="calendar.week.today"
        disabled={paused}
        onClick={() => {
          paging.athleteNavigates();
          actions?.today();
        }}
      >
        {say("plan.calendar.today")}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon"
        data-usage="calendar.week.next"
        aria-label={say("plan.calendar.next")}
        disabled={paused}
        onClick={() => {
          paging.athleteNavigates();
          actions?.next();
        }}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
  const detailsPlanId = read?.plan?.planId;
  const navigation = (
    <div className="flex shrink-0 flex-nowrap items-center gap-3">
      {detailsPlanId === undefined ? null : (
        <>
          <Button
            type="button"
            variant="outline"
            disabled={locked}
            data-usage="calendar.plan.open-details"
            data-plan-details-open=""
            onClick={() => {
              if (clearSheets("details")) detailsActions?.open(detailsPlanId);
            }}
          >
            {say("plan.calendar.details.open")}
          </Button>
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-line" />
        </>
      )}
      {stepper}
    </div>
  );
  return (
    <Page
      ref={pageWidth.page}
      title={say("sidebar.views.calendar")}
      titleRef={title}
      titleClassName="focus:outline-none"
      {...(subtitle === undefined ? {} : { subtitle })}
      busy={state.kind === "loading" || (state.kind === "ready" && state.refresh === "refreshing")}
      action={navigation}
      className="calendar-view relative @container/calendar"
      contentMode="workspace"
    >
      <div
        className={cn(
          "h-full min-h-0 overflow-auto scrollbar-gutter-stable px-5 pt-3.5",
          move.kind === "closed" ? "pb-6" : "pb-96",
          dockClass(docked),
        )}
        data-page-scroll=""
      >
        {state.kind === "unavailable" ? (
          <section className="flex flex-col items-start gap-3 py-6" role="alert">
            <p className="m-0 text-sm text-ink-2">{say("plan.calendar.unavailable")}</p>
            <Button
              type="button"
              variant="outline"
              data-usage="calendar.load.retry"
              onClick={() => actions?.refresh()}
            >
              {say("plan.calendar.retry")}
            </Button>
          </section>
        ) : null}
        {state.kind === "ready" ? (
          <div className="flex min-w-0 flex-col gap-3" data-calendar-state="ready">
            {state.refresh === "failed" ? (
              <RefreshFailed
                onRetry={() => {
                  if (!paging.retry()) actions?.refresh();
                }}
              />
            ) : null}
            <OldPlanCleanup read={state.read} />
            <ChangesBanner read={state.read} />
            <WeekReady read={state.read} clear={() => clearSheets("approve")} />
            <KeepingEasyBanner read={state.read} />
            {state.read.plan === null ? (
              <NoPlanCard read={state.read} />
            ) : (
              <>
                <SeasonStrip
                  plan={state.read.plan}
                  onWeek={(dateKey) => {
                    paging.athleteNavigates();
                    actions?.showWeekOf(dateKey);
                  }}
                />
                {state.read.plan.mode === "flexible" ? (
                  <p className="m-0 text-xs leading-4 text-ink-2">
                    {say("coachChat.planCreation.pickDaily")}
                  </p>
                ) : null}
              </>
            )}
            {state.custom?.kind === "failed" ? (
              <CustomFailed onRetry={() => actions?.refresh()} />
            ) : null}
            <CalendarGrid
              read={state.read}
              rows={calendarRows(state.read, state.range, customList(state.custom))}
              firstDay={firstDay}
              highlighted={beingApproved(state.read, approval)}
              selected={workoutCard.kind === "open" ? workoutCard.workoutId : changeWorkoutId}
              selectedCustom={customSheet.kind === "open" ? customSheet.eventId : null}
              markedCustom={markedEventId(state.custom, customMark)}
              onOpenCustom={(eventId) => customActions?.open(eventId)}
              onOpen={(planWorkoutId) => {
                const planId = state.read.plan?.planId;
                const opened = state.read.plan?.workouts.find(
                  (workout) => workout.id === planWorkoutId,
                );
                if (planId === undefined || opened === undefined) return;
                const changed = opened.copy.kind === "changed-in-intervals";
                if (!clearSheets(changed ? "change" : "card")) return;
                if (changed) changeActions?.open(planId, planWorkoutId);
                else workoutActions?.open(planId, planWorkoutId);
              }}
              onOpenActivity={(activityId) => {
                if (reviewActions === null) return;
                recordUsage({ name: "workout_opened", properties: { kind: "activity" } });
                reviewActions.openRide(activityId);
              }}
              moving={movingView(state.read, move) ?? landing}
              onMove={(workoutId, toDateKey) => {
                const planId = state.read.plan?.planId;
                const preview = movePreview(state.read, workoutId, toDateKey, true);
                if (planId !== undefined && clearSheets("move")) {
                  startMoveBy("drag", () =>
                    moveActions?.request(planId, workoutId, toDateKey, preview?.canSwap === true),
                  );
                }
              }}
            />
          </div>
        ) : null}
      </div>
      {state.kind === "ready" ? (
        <CustomLayer read={state.read} range={state.range} custom={state.custom} />
      ) : null}
      {state.kind === "ready" && sheetsClosed ? (
        <ApprovalLayer read={state.read} view={approveView} />
      ) : null}
      {state.kind === "ready" ? (
        <WorkoutLayer
          read={state.read}
          workout={shownWorkout}
          onMove={(planId, workout, toDateKey) => {
            if (!clearSheets("move")) return;
            returnFocus(workout.id);
            startMoveBy("button", () =>
              moveActions?.request(
                planId,
                workout.id,
                toDateKey,
                movePreview(state.read, workout.id, toDateKey, true)?.canSwap === true,
              ),
            );
          }}
          onClose={(workoutId) => {
            returnFocus(workoutId);
            workoutActions?.close();
          }}
        />
      ) : null}
      {state.kind === "ready" ? (
        <MoveLayer
          read={state.read}
          takePaged={paging.takePaged}
          onPageBack={(workoutId, dateKey) => {
            returnFocus(workoutId, state.read);
            actions?.showWeekOf(dateKey);
          }}
        />
      ) : null}
      {state.kind === "ready" ? <DetailsLayer read={state.read} /> : null}
      {state.kind === "ready" ? <ChangeLayer read={state.read} /> : null}
    </Page>
  );
}
