import { usePhrasebook } from "@enduragent/i18n/react";
import type { CatalogKey } from "@enduragent/i18n";
import type { Phrasebook } from "@enduragent/i18n/messages";
import { chatFeedbackMessage } from "./copy";
import { useChatDate } from "./use-chat-date";
import { differenceText } from "./plan-change-difference";
import type {
  ListPlansResult,
  PlanChangeModel,
  PlanChangePendingCheck,
} from "@enduragent/coach-contract";
import {
  PlanChangeEventSourceSchema,
  PlanChangeFtpSourcesSchema,
  PlanChangeIntentSchema,
  PlanChangeRequestSchema,
} from "@enduragent/coach-contract";
import { useEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { Button } from "@enduragent/ui";
import { Fact, PlanCard } from "./plan-card";
import {
  planChangePendingCheck,
  type ChatActions,
  type PlanChangeSurfaceState,
} from "../../state/chat-slice";
import { useEnduragentStore } from "../../state/store";

import { AnswerCheckCard } from "./AnswerCheckCard";
import { PendingChangeActions } from "./PendingChangeActions";
import { KeptEditLines, KeptEditMark } from "./KeptEdit";
import { supportingEventDifference } from "../../plan/supporting-events";
import { compactWorkoutChange } from "../../chat/compact-change";
import { CompactPlanChangeCard } from "./CompactPlanChangeCard";

const days: readonly CatalogKey[] = [
  "chat.planChange.day.mon",
  "chat.planChange.day.tue",
  "chat.planChange.day.wed",
  "chat.planChange.day.thu",
  "chat.planChange.day.fri",
  "chat.planChange.day.sat",
  "chat.planChange.day.sun",
];
function dayKey(day: number): CatalogKey {
  return days[day - 1] ?? "chat.planChange.day.mon";
}

const statusLabels = {
  pending: "chat.planChange.status.pending",
  applied: "chat.planChange.status.applied",
  cancelled: "chat.planChange.status.cancelled",
  superseded: "chat.planChange.status.superseded",
  stale: "chat.planChange.status.stale",
} satisfies Record<PlanChangeModel["status"], CatalogKey>;

const historyLines = {
  applied: "chat.planChange.historyLine.applied",
  cancelled: "chat.planChange.historyLine.cancelled",
  superseded: "chat.planChange.historyLine.superseded",
  stale: "chat.planChange.historyLine.stale",
} satisfies Record<Exclude<PlanChangeModel["status"], "pending">, CatalogKey>;

function sayFeedback(value: string, say: Phrasebook["say"]): string {
  const message = chatFeedbackMessage(value);
  return message === null ? value : say(message);
}

function ChangeCard(props: {
  eyebrow: string;
  title: string;
  status?: string;
  summary?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  pendingNavigationKey?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <PlanCard
      {...props}
      aria-label={props.title}
      headingTabIndex={-1}
      statusClassName="inline-flex shrink-0 items-center gap-[calc(var(--row-inset)/2)] text-xs font-normal whitespace-nowrap text-ink-2"
    />
  );
}

function SupportingEventFacts({
  change,
  library,
}: {
  change: PlanChangeModel;
  library: ListPlansResult;
}): ReactElement {
  const phrasebook = usePhrasebook();
  const { say } = phrasebook;
  const formatCivilDate = useChatDate();
  const events = supportingEventDifference(library, change);
  return (
    <>
      <Fact valueAs="div" label={say("chat.planChange.eventsBefore")}>
        {events.before
          .map((event) =>
            say("chat.planChange.eventValue", {
              name: event.name,
              date: formatCivilDate(event.date),
              role: say(
                event.role === "Important"
                  ? "chat.supportingEvent.role.important"
                  : "chat.supportingEvent.role.training",
              ),
            }),
          )
          .join("; ") || say("chat.planChange.none")}
      </Fact>
      <Fact valueAs="div" label={say("chat.planChange.eventsAfter")}>
        {events.after
          .map((event) =>
            say("chat.planChange.eventValue", {
              name: event.name,
              date: formatCivilDate(event.date),
              role: say(
                event.role === "Important"
                  ? "chat.supportingEvent.role.important"
                  : "chat.supportingEvent.role.training",
              ),
            }),
          )
          .join("; ") || say("chat.planChange.none")}
      </Fact>
    </>
  );
}

type WeekTotals = PlanChangeModel["totals"]["before"]["weeks"];

function weekMinutes(weeks: WeekTotals, number: number): number {
  return weeks.find((week) => week.number === number)?.minutes ?? 0;
}

function datedMinutes(workout: PlanChangeModel["diff"][number]["before"]): number {
  return workout === null || workout.date === null ? 0 : workout.minutes;
}

function splitWeeks(change: PlanChangeModel): {
  readonly changedWeeks: readonly number[];
  readonly unchangedWeeks: readonly number[];
} {
  const { before, after } = change.totals;
  const weeks = [...new Set([...before.weeks, ...after.weeks].map((week) => week.number))];
  const weekDelta = (number: number) =>
    Math.abs(weekMinutes(after.weeks, number) - weekMinutes(before.weeks, number));
  const rowDeltas = change.diff.map((row) =>
    Math.abs(datedMinutes(row.after) - datedMinutes(row.before)),
  );
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const rowsStayOnTheirDay = change.diff.every(
    (row) =>
      row.before?.date == null || row.after?.date == null || row.before.date === row.after.date,
  );
  const weekTotalsTraceEveryWorkout =
    rowsStayOnTheirDay &&
    rowDeltas.every((delta) => delta > 0) &&
    sum(rowDeltas) === sum(weeks.map(weekDelta));
  const unchanged = (number: number) =>
    weekTotalsTraceEveryWorkout &&
    before.weeks.some((week) => week.number === number) &&
    after.weeks.some((week) => week.number === number) &&
    weekDelta(number) === 0;
  return {
    changedWeeks: weeks.filter((number) => !unchanged(number)),
    unchangedWeeks: weeks.filter(unchanged),
  };
}

function Difference({
  change,
  library,
  showSupportingEvents = true,
}: {
  change: PlanChangeModel;
  library: ListPlansResult;
  showSupportingEvents?: boolean;
}): ReactElement {
  const phrasebook = usePhrasebook();
  const { say, format } = phrasebook;
  const formatCivilDate = useChatDate();
  const events = supportingEventDifference(library, change);
  const { changedWeeks: weekNumbers, unchangedWeeks } = splitWeeks(change);
  return (
    <>
      {showSupportingEvents &&
      (change.intent.kind === "supporting-event" ||
        (change.intent.kind === "inverse" &&
          JSON.stringify(events.before) !== JSON.stringify(events.after))) ? (
        <div
          role="table"
          className="border-t border-line [&+[role=table]]:border-t-0"
          aria-label={say("chat.planChange.events")}
        >
          <SupportingEventFacts change={change} library={library} />
        </div>
      ) : null}
      <div
        role="table"
        className="border-t border-line [&+[role=table]]:border-t-0"
        aria-label={say("chat.planChange.affectedWorkouts")}
      >
        {change.diff.map((row) => (
          <Fact
            valueAs="div"
            key={row.workoutId}
            label={row.before?.name ?? row.after?.name ?? say("chat.planChange.workout")}
            className={row.keptEdit === undefined ? undefined : "-mx-2 bg-warn/10 px-2"}
          >
            {differenceText(change, row, phrasebook, formatCivilDate)}
            {row.keptEdit === undefined ? null : <KeptEditMark keptEdit={row.keptEdit} />}
          </Fact>
        ))}
      </div>
      <KeptEditLines change={change} />
      <div
        role="table"
        className="border-t border-line [&+[role=table]]:border-t-0"
        aria-label={say("chat.planChange.totals")}
      >
        <Fact valueAs="div" label={say("chat.planChange.planTotals")}>
          {say("chat.planChange.minuteDifference", {
            before: format.number(change.totals.before.plan, { useGrouping: false }),
            after: format.number(change.totals.after.plan, { useGrouping: false }),
          })}
        </Fact>
        {weekNumbers.map((number) => {
          const before = change.totals.before.weeks.find((week) => week.number === number);
          const after = change.totals.after.weeks.find((week) => week.number === number);
          return (
            <Fact
              valueAs="div"
              key={number}
              label={say("chat.planChange.week", {
                number: format.number(number, { useGrouping: false }),
              })}
            >
              {say("chat.planChange.minuteDifference", {
                before:
                  before === undefined
                    ? say("chat.planChange.notInPlan")
                    : format.number(before.minutes, { useGrouping: false }),
                after:
                  after === undefined
                    ? say("chat.planChange.notInPlan")
                    : format.number(after.minutes, { useGrouping: false }),
              })}
            </Fact>
          );
        })}
      </div>
      {unchangedWeeks.length === 0 ? null : (
        <p
          className="m-0 py-[calc(var(--row-inset)+1px)] text-xs leading-4 text-ink-2"
          data-parity="plan-change.unchanged-weeks"
        >
          {say("chat.planChange.unchangedWeeks", {
            count: unchangedWeeks.length,
            weeks: format.list(
              unchangedWeeks.map((number) => format.number(number, { useGrouping: false })),
            ),
          })}
        </p>
      )}
      {change.diff.length === 0 ? (
        <p className="m-0 text-sm text-ink-2">{say("chat.planChange.noChanges")}</p>
      ) : null}
    </>
  );
}

function premiseValue(
  premise: PlanChangeModel["premises"][number],
  { say, format }: Phrasebook,
  formatCivilDate: (value: string) => string,
): ReactNode {
  if (premise.id === "confirmed-limits") {
    return typeof premise.value === "string" && premise.value.trim() ? premise.value : null;
  }
  if (premise.id === "request") {
    const parsed = PlanChangeRequestSchema.safeParse(premise.value);
    if (parsed.success && parsed.data.kind === "text") return parsed.data.text;
  }
  if (premise.id === "ftp-sources") {
    const parsed = PlanChangeFtpSourcesSchema.safeParse(premise.value);
    if (!parsed.success) return null;
    const labels = {
      manual: say("chat.planChange.ftpSource.manual"),
      "intervals-ftp": say("chat.planChange.ftpSource.intervalsFtp", { provider: "Intervals.icu" }),
      "intervals-eftp": say("chat.planChange.ftpSource.intervalsEftp", {
        provider: "Intervals.icu",
      }),
    };
    return (
      <ul className="m-0 grid list-none gap-1 p-0">
        {parsed.data.candidates.map((candidate) => (
          <li key={candidate.source}>
            {say(
              candidate.selected ? "chat.planChange.ftpSelected" : "chat.planChange.ftpCandidate",
              {
                source: labels[candidate.source],
                watts: format.number(candidate.watts, { useGrouping: false }),
              },
            )}
          </li>
        ))}
        {parsed.data.requestedFtp !== null ? (
          <li>
            {say("chat.planChange.ftpEntry", {
              watts: format.number(parsed.data.requestedFtp, { useGrouping: false }),
            })}
          </li>
        ) : null}
      </ul>
    );
  }
  if (premise.id === "event-source") {
    const parsed = PlanChangeEventSourceSchema.safeParse(premise.value);
    return parsed.success
      ? say("chat.planChange.eventValue", {
          name: parsed.data.name,
          date: formatCivilDate(parsed.data.date),
          role: parsed.data.category,
        })
      : null;
  }
  if (premise.id === "undone-change") {
    const value = premise.value;
    return value !== null &&
      typeof value === "object" &&
      "title" in value &&
      typeof value.title === "string"
      ? value.title
      : null;
  }
  const parsed = PlanChangeIntentSchema.safeParse(premise.value);
  if (!parsed.success) return null;
  const intent = parsed.data;
  switch (intent.kind) {
    case "weekday-duration":
      return say("chat.planChange.weekdayMinutes", {
        day: say(dayKey(intent.day)),
        minutes: format.number(intent.minutes, { useGrouping: false }),
      });
    case "weekday-unavailable":
      return say("chat.planChange.weekdayBlocked", { day: say(dayKey(intent.day)) });
    case "hard-weekday":
      return say("chat.planChange.weekdayEasy", { day: say(dayKey(intent.day)) });
    case "weekly-duration":
      return say("chat.planChange.weeklyHours", {
        count: intent.hours,
        hours: format.number(intent.hours, { useGrouping: false }),
      });
    case "longest-workout":
      return say("chat.planChange.minutes", {
        minutes: format.number(intent.minutes, { useGrouping: false }),
      });
    case "choose-workout":
    case "easy-ride":
    case "inverse":
    case "supporting-event":
      return null;
    case "ftp":
      return say("chat.planChange.watts", {
        watts: format.number(intent.watts, { useGrouping: false }),
      });
  }
}

function PlanChangeCheckEditor(props: {
  readonly check: PlanChangePendingCheck;
  readonly onBack: () => void;
}): ReactElement {
  const actions = useEnduragentStore((store) => store.chatActions);
  const busy = useEnduragentStore((store) => store.planChange.busy);
  const error = useEnduragentStore((store) => store.planChange.error);
  const [text, setText] = useState(props.check.submission.text);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    editor.current?.focus();
  }, []);
  return (
    <PlanCard
      eyebrow="Plan change"
      title="What would you like to change?"
      aria-label="Change your answer"
    >
      <form
        className="grid gap-inset"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim().length === 0 || text.length > 2000 || busy) return;
          actions?.previewPlanChange({ kind: "text", text: text.trim() });
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || busy) return;
          event.preventDefault();
          props.onBack();
        }}
      >
        <label className="grid gap-[calc(var(--inset)/2)] text-xs font-semibold leading-4 text-ink-2">
          Your change
          <textarea
            ref={editor}
            data-parity="custom.textarea"
            className="min-h-[var(--ctl-h-lg)] resize-y rounded-ctl border border-line-2 bg-sunk px-ctl-px-sm py-2 text-sm font-semibold leading-5 text-ink outline-none focus:border-ring focus:ring-3 focus:ring-ring/20"
            value={text}
            maxLength={2000}
            rows={3}
            disabled={busy}
            onChange={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
          />
        </label>
        {error === null ? null : (
          <p role="alert" className="m-0 text-sm leading-5 text-danger">
            {error}
          </p>
        )}
        <div className="mt-row flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="border-line bg-surface"
            disabled={busy}
            onClick={props.onBack}
          >
            Back
          </Button>
          <Button type="submit" disabled={busy || actions === null || text.trim().length === 0}>
            Continue
          </Button>
        </div>
      </form>
    </PlanCard>
  );
}

export function PlanChangeCheckDock(props: {
  readonly onEditorOpenChange: (open: boolean) => void;
}): ReactElement | null {
  const library = useEnduragentStore((store) => store.planLibrary.value);
  const state = useEnduragentStore((store) => store.planChange);
  const setState = useEnduragentStore((store) => store.setPlanChange);
  const actions = useEnduragentStore((store) => store.chatActions);
  const check = planChangePendingCheck(state, library);
  const editing = check !== null && state.checkEditing === true;
  useEffect(() => {
    props.onEditorOpenChange(editing);
    return () => props.onEditorOpenChange(false);
  }, [editing, props.onEditorOpenChange]);
  if (!library?.active || check === null) return null;
  const setEditing = (next: boolean): void =>
    setState({
      ...state,
      checkEditing: next,
      focusRequest: { target: "check", revision: (state.focusRequest?.revision ?? 0) + 1 },
    });
  return (
    <section aria-label="Plan change dock" data-plan-creation-dock>
      {editing ? (
        <PlanChangeCheckEditor key={check.checkId} check={check} onBack={() => setEditing(false)} />
      ) : (
        <AnswerCheckCard
          check={state.error === null ? check : { ...check, state: "error", message: state.error }}
          neutralDefault="keep my Plan as it is"
          focusRevision={state.focusRequest?.revision}
          disabled={state.busy || actions === null}
          onEdit={() => setEditing(true)}
          onAction={(action) =>
            actions?.previewPlanChange({ kind: "check-action", checkId: check.checkId, action })
          }
        />
      )}
    </section>
  );
}

export function PlanChangeNotice(): ReactElement | null {
  const { say, format } = usePhrasebook();
  const library = useEnduragentStore((store) => store.planLibrary.value);
  const state = useEnduragentStore((store) => store.planChange);
  if (library?.active == null) return null;
  const paused = library.changesPaused != null;
  const notice = paused
    ? say("chat.planChange.paused", { hours: format.number(24, { useGrouping: false }) })
    : state.notice;
  if (notice === null) return null;
  return (
    <div
      id="plan-changes-notice"
      role="status"
      tabIndex={-1}
      className="m-0 rounded-ctl bg-surface-2 p-row text-sm text-ink"
    >
      <p className="m-0 text-xs leading-4 text-ink-2">{sayFeedback(notice, say)}</p>
    </div>
  );
}

function usePlanChangeControls(): {
  readonly library: ListPlansResult | null;
  readonly state: PlanChangeSurfaceState;
  readonly actions: ChatActions | null;
  readonly activeView: string;
  readonly paused: boolean;
  readonly checkPending: boolean;
  readonly pausedReason: string | undefined;
} {
  const library = useEnduragentStore((store) => store.planLibrary.value);
  const state = useEnduragentStore((store) => store.planChange);
  const actions = useEnduragentStore((store) => store.chatActions);
  const activeView = useEnduragentStore((store) => store.activeView);
  const paused = library?.changesPaused != null;
  return {
    library,
    state,
    actions,
    activeView,
    paused,
    checkPending: planChangePendingCheck(state, library) !== null,
    pausedReason: paused ? "plan-changes-notice" : undefined,
  };
}

export function CurrentPlanChangeCards(): ReactElement | null {
  const { say, format } = usePhrasebook();
  const { library, state, actions, activeView, paused, checkPending, pausedReason } =
    usePlanChangeControls();
  const focusTarget = state.focusRequest?.target;
  const focusRevision = state.focusRequest?.revision;
  useEffect(() => {
    if (activeView !== "chat" || state.busy || focusTarget !== "change") return;
    if (paused) document.getElementById("plan-changes-notice")?.focus();
    else if (!checkPending) document.getElementById("message")?.focus();
  }, [focusTarget, focusRevision, state.busy, activeView, paused, checkPending]);
  if (library?.active == null) return null;
  const todayChoice = library.active.todayChoice;
  return (
    <section className="grid min-w-0 gap-4">
      {state.error ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {sayFeedback(state.error, say)}
        </p>
      ) : null}
      {todayChoice ? (
        <ChangeCard
          eyebrow={say("chat.planChange.today")}
          title={say("chat.planChange.chooseWorkout")}
        >
          <ul className="m-0 grid list-none p-0">
            {todayChoice.eligible.map((workout) => (
              <li
                key={workout.workoutId}
                className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-start gap-3 border-b border-line py-[calc(var(--row-inset)+1px)] last:border-b-0 max-md:grid-cols-1 max-md:gap-1"
              >
                <span className="text-sm leading-5">
                  {say("chat.planChange.workoutOption", {
                    name: workout.name,
                    minutes: format.number(workout.minutes, { useGrouping: false }),
                  })}
                </span>
                <Button
                  variant="outline"
                  className="justify-self-start border-line bg-surface"
                  disabled={paused || state.busy || checkPending || actions === null}
                  aria-describedby={pausedReason}
                  onClick={() =>
                    actions?.previewPlanChange({
                      kind: "choose-workout",
                      workoutId: workout.workoutId,
                    })
                  }
                >
                  {say("chat.planChange.reviewWorkout", { name: workout.name })}
                </Button>
              </li>
            ))}
            {todayChoice.blocked.map((workout) => (
              <li
                key={workout.workoutId}
                className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-start gap-3 border-b border-line py-[calc(var(--row-inset)+1px)] last:border-b-0 max-md:grid-cols-1 max-md:gap-1"
              >
                <span className="text-sm leading-5">{workout.name}</span>
                <div className="text-sm leading-5">{workout.reason}</div>
              </li>
            ))}
          </ul>
          {todayChoice.eligible.length === 0 && todayChoice.reason ? (
            <p className="m-0 text-sm leading-5 text-ink-2">{todayChoice.reason}</p>
          ) : null}
        </ChangeCard>
      ) : null}
    </section>
  );
}

export function PlanChangeCard(props: { readonly change: PlanChangeModel }): ReactElement | null {
  const phrasebook = usePhrasebook();
  const { say } = phrasebook;
  const formatCivilDate = useChatDate();
  const { library, state, actions, activeView, paused, checkPending, pausedReason } =
    usePlanChangeControls();
  const [source, setSource] = useState<{ change: PlanChangeModel; difference: boolean } | null>(
    null,
  );
  const sourceHeading = useRef<HTMLHeadingElement>(null);
  const sourceOpener = useRef<HTMLButtonElement | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const change = props.change;
  const pending = change.status === "pending";
  const focusTarget = state.focusRequest?.target;
  const focusRevision = state.focusRequest?.revision;
  useEffect(() => {
    if (activeView !== "chat" || state.busy || !pending) return;
    if (focusTarget === "preview" || focusTarget === "change") previewHeading.current?.focus();
  }, [focusTarget, focusRevision, state.busy, pending, activeView]);
  useEffect(() => {
    if (source) sourceHeading.current?.focus();
  }, [source]);
  const activePlanId = library?.active?.planId ?? null;
  useEffect(() => {
    setSource(null);
  }, [activePlanId, change.status]);
  if (library?.active == null) return null;
  const compact = compactWorkoutChange(change);
  if (
    compact !== null &&
    (pending || change.status === "applied" || change.status === "cancelled")
  ) {
    return (
      <CompactPlanChangeCard
        change={change}
        compact={compact}
        actions={actions}
        busy={state.busy || checkPending}
        paused={paused}
        pausedReason={pausedReason}
        calendarConnected={library.calendarConnected}
        headingRef={previewHeading}
      />
    );
  }
  const openSource = (difference: boolean, button: HTMLButtonElement): void => {
    sourceOpener.current = button;
    setSource({ change, difference });
  };
  const pendingNavigationKey = pending ? `plan-change:${change.changeId}` : undefined;
  return (
    <section className="grid min-w-0 gap-4">
      {change.status === "pending" ? (
        <ChangeCard
          eyebrow={say("chat.planChange.title")}
          title={change.title}
          status={say("chat.planChange.status.pending")}
          headingRef={previewHeading}
          pendingNavigationKey={pendingNavigationKey}
          summary={
            change.intent.kind === "inverse"
              ? say("chat.planChange.restoreSummary")
              : say("chat.planChange.reviewSummary")
          }
        >
          {change.details ? (
            <div
              data-plan-change-details
              className="m-0 rounded-ctl bg-surface-2 p-row text-sm leading-5 text-ink"
            >
              <p className="m-0 text-xs leading-4 text-ink-2">{change.details}</p>
            </div>
          ) : null}
          <Difference change={change} library={library} showSupportingEvents={false} />
          <div
            role="table"
            className="border-t border-line [&+[role=table]]:border-t-0"
            aria-label={say("chat.planChange.facts")}
          >
            <Fact valueAs="div" label={say("chat.planChange.mainGoal")}>
              {library.active.name}
            </Fact>
            <SupportingEventFacts change={change} library={library} />
            <Fact valueAs="div" label={say("chat.planChange.confidence")}>
              {change.confidence}
            </Fact>
          </div>
          <div>
            <Button
              variant="outline"
              className="border-line bg-surface"
              onClick={(event) => openSource(false, event.currentTarget)}
            >
              {say("chat.planChange.viewEvidence")}
            </Button>
          </div>
          <PendingChangeActions
            change={change}
            navigationKey={pendingNavigationKey}
            busy={state.busy || checkPending}
            paused={paused}
            pausedReason={pausedReason}
          />
        </ChangeCard>
      ) : (
        <ChangeCard
          eyebrow={say("chat.planChange.history")}
          title={change.title}
          status={say(statusLabels[change.status])}
          summary={say(historyLines[change.status])}
        >
          <div className="flex flex-wrap gap-inset">
            <Button
              variant="outline"
              className="border-line bg-surface"
              onClick={(event) => openSource(false, event.currentTarget)}
            >
              {say("chat.planChange.historicalEvidence")}
            </Button>
            {change.status === "applied" && change.undo?.eligible ? (
              <Button
                variant="outline"
                className="border-line bg-surface"
                disabled={paused || state.busy || checkPending || actions === null}
                aria-describedby={pausedReason}
                onClick={() =>
                  actions?.previewPlanChange({ kind: "inverse", changeId: change.changeId })
                }
              >
                {say("chat.planChange.undo")}
              </Button>
            ) : null}
            <Button
              variant="outline"
              className="border-line bg-surface"
              onClick={(event) => openSource(true, event.currentTarget)}
            >
              {say("chat.planChange.readDifference")}
            </Button>
          </div>
        </ChangeCard>
      )}
      {source ? (
        <ChangeCard
          eyebrow={say("chat.planChange.evidence")}
          title={say("chat.planChange.sourceDetails")}
          headingRef={sourceHeading}
        >
          {source.difference ? (
            <>
              <p className="m-0 text-sm text-ink-2">{say(statusLabels[source.change.status])}</p>
              <Difference change={source.change} library={library} />
            </>
          ) : null}
          <div
            role="table"
            className="border-t border-line [&+[role=table]]:border-t-0"
            aria-label={say("chat.planChange.sourceDetails")}
          >
            {source.change.premises.map((premise) => {
              const value = premiseValue(premise, phrasebook, formatCivilDate);
              return value === null ? null : (
                <Fact
                  valueAs="div"
                  key={premise.id}
                  label={say("chat.planChange.premiseLabel", {
                    label: premise.label,
                    source: premise.source,
                  })}
                >
                  {value}
                </Fact>
              );
            })}
          </div>
          <div className="mt-row flex flex-wrap gap-inset">
            <Button
              variant="outline"
              className="border-line bg-surface"
              onClick={() => {
                setSource(null);
                sourceOpener.current?.focus();
              }}
            >
              {say("common.back")}
            </Button>
          </div>
        </ChangeCard>
      ) : null}
    </section>
  );
}
