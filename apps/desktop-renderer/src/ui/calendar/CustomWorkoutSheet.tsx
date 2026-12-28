import type { CustomWorkout } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { Cloud, CloudCheck, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, type ReactElement, type ReactNode } from "react";
import {
  customBusy,
  type ChangedStep,
  type CustomSheetState,
  type RemoveStep,
} from "../../calendar/custom-workout-controller";
import { customDateKey } from "../../calendar/grid";
import type { CalendarCustomWorkoutActions } from "../../state/calendar-custom-workout-slice";
import { useEnduragentStore } from "../../state/store";
import { landFocus, moveFocus } from "../focus-landing";
import { PowerChart } from "../coach-chat/workout/PowerChart";
import { Steps } from "../coach-chat/workout/steps";
import { useWorkoutText } from "../coach-chat/workout/text";
import { useCalendarText } from "./calendar-text";
import { SHEET_FRAME } from "./sheet-frame";

type Open = Extract<CustomSheetState, { kind: "open" }>;

function Waiting(props: { readonly children: ReactNode }): ReactElement {
  return (
    <>
      <LoaderCircle
        aria-hidden="true"
        className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
      />
      {props.children}
    </>
  );
}

function focusInSheet(line: HTMLElement | null, afterLanding: boolean): void {
  const sheet = line?.closest("[data-custom-workout-sheet]") ?? null;
  moveFocus(line, { landing: afterLanding ? sheet : false, pressedIn: sheet });
}

function ResultLine(props: {
  readonly role: "alert" | "status";
  readonly className: string;
  readonly children: ReactNode;
}): ReactElement {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => focusInSheet(line.current, true), []);
  return (
    <p
      ref={line}
      tabIndex={-1}
      className={`m-0 focus:outline-none ${props.className}`}
      role={props.role}
    >
      {props.children}
    </p>
  );
}

function Done(props: { readonly children: ReactNode }): ReactElement {
  return (
    <ResultLine role="status" className="flex items-center gap-2 text-sm text-ink-2">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-ok" />
      {props.children}
    </ResultLine>
  );
}

function NotOnIntervals(props: { readonly afterPress: boolean }): ReactElement {
  const { say } = usePhrasebook();
  const status = useRef<HTMLSpanElement>(null);
  const { afterPress } = props;
  useEffect(() => {
    if (afterPress) focusInSheet(status.current, true);
  }, [afterPress]);
  return (
    <span
      ref={status}
      role="status"
      tabIndex={-1}
      className="inline-flex items-center gap-1.25 focus:outline-none"
      data-custom-copy="gone"
    >
      <Cloud className="size-4 shrink-0" aria-hidden="true" />
      {say("plan.calendar.custom.notOnIntervals")}
    </span>
  );
}

function ChangedPanel(props: {
  readonly workout: CustomWorkout;
  readonly gone: boolean;
  readonly step: ChangedStep;
  readonly actions: CalendarCustomWorkoutActions | null;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useWorkoutText();
  const { workout, step, actions } = props;
  if (step.kind === "done") {
    const duration = text.duration(step.workout.facts.durationSeconds);
    return (
      <Done>
        {step.action === "keep"
          ? say("plan.calendar.custom.kept", { duration })
          : say("plan.calendar.custom.restored", { duration })}
      </Done>
    );
  }
  if (props.gone || workout.changed === null) return null;
  return <ChangedChoice workout={workout} step={step} actions={actions} />;
}

function ChangedChoice(props: {
  readonly workout: CustomWorkout;
  readonly step: Exclude<ChangedStep, { kind: "done" }>;
  readonly actions: CalendarCustomWorkoutActions | null;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useWorkoutText();
  const { workout, step, actions } = props;
  const lead = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (step.kind === "working") focusInSheet(lead.current, false);
  }, [step.kind]);
  if (workout.changed === null) return null;
  const now = text.duration(workout.facts.durationSeconds);
  const yours = text.duration(workout.changed.yours.durationSeconds);
  const working = step.kind === "working" ? step.action : null;
  return (
    <section
      className="flex flex-col gap-2 rounded-ctl border border-warn bg-[color-mix(in_srgb,var(--warn)_10%,var(--surface))] p-3"
      data-custom-changed=""
      aria-busy={working !== null}
    >
      <p ref={lead} tabIndex={-1} className="m-0 text-sm text-ink focus:outline-none">
        <strong>{say("plan.calendar.custom.changedLead")}</strong>{" "}
        {say("plan.calendar.custom.changedNow", { duration: now })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={working !== null}
          data-usage="calendar.custom.keep"
          onClick={() => actions?.keep()}
        >
          {working === "keep" ? (
            <Waiting>{say("plan.calendar.custom.keeping")}</Waiting>
          ) : (
            say("plan.calendar.custom.keep", { duration: now })
          )}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={working !== null}
          data-usage="calendar.custom.restore"
          onClick={() => actions?.restore()}
        >
          {working === "restore" ? (
            <Waiting>{say("plan.calendar.custom.restoring")}</Waiting>
          ) : (
            say("plan.calendar.custom.restore", { duration: yours })
          )}
        </Button>
      </div>
      {step.kind === "failed" ? (
        <ResultLine role="alert" className="text-xs text-danger">
          {step.action === "keep"
            ? say("plan.calendar.custom.keepFailed")
            : say("plan.calendar.custom.restoreFailed")}
        </ResultLine>
      ) : null}
    </section>
  );
}

function RemoveConfirm(props: {
  readonly step: RemoveStep;
  readonly actions: CalendarCustomWorkoutActions | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const questionId = useId();
  const question = useRef<HTMLParagraphElement>(null);
  const removing = props.step.kind === "removing";
  const failed = props.step.kind === "failed";
  useEffect(() => {
    if (!failed) focusInSheet(question.current, false);
  }, [failed, removing]);
  return (
    <section
      aria-labelledby={questionId}
      aria-busy={removing}
      className="flex flex-col gap-2 rounded-ctl border border-line p-3"
      data-custom-remove={props.step.kind}
    >
      <p
        ref={question}
        id={questionId}
        tabIndex={-1}
        className="m-0 text-sm text-ink focus:outline-none"
      >
        {say("plan.calendar.custom.removeQuestion")}
      </p>
      {props.step.kind === "failed" ? (
        <ResultLine role="alert" className="text-xs text-danger">
          {say("plan.calendar.custom.removeFailed")}
        </ResultLine>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="border-danger bg-danger text-surface hover:bg-danger/90"
          disabled={removing}
          data-usage="calendar.custom.remove-confirm"
          onClick={() => props.actions?.confirmRemove()}
        >
          {removing ? (
            <Waiting>{say("plan.calendar.custom.removing")}</Waiting>
          ) : (
            say("plan.calendar.custom.removeConfirm")
          )}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={removing}
          data-usage="calendar.custom.remove-cancel"
          onClick={() => props.actions?.cancelRemove()}
        >
          {say("plan.calendar.custom.cancel")}
        </Button>
      </div>
    </section>
  );
}

export function CustomWorkoutSheet(props: {
  readonly workout: CustomWorkout;
  readonly state: Open;
  readonly todayDateKey: number;
  readonly offWeek: boolean;
  readonly onGoToDay: (dateKey: number) => void;
  readonly actions: CalendarCustomWorkoutActions | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const calendar = useCalendarText();
  const text = useWorkoutText();
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const removeButton = useRef<HTMLButtonElement>(null);
  const { workout, state, actions } = props;
  const { facts } = workout;
  const asking = state.remove.kind !== "none";
  const wasAsking = useRef(asking);
  const choiceShown = !state.gone && state.changed.kind !== "done" && workout.changed !== null;
  useEffect(() => {
    const marked = useEnduragentStore.getState().calendarCustomMark !== null;
    const tile = document.querySelector(`[data-custom-event-id="${workout.eventId}"]`);
    moveFocus(heading.current, marked ? {} : { landing: true, pressedIn: tile });
  }, []);
  useEffect(() => {
    if (!choiceShown) moveFocus(heading.current);
  }, [choiceShown]);
  useEffect(() => {
    if (wasAsking.current && !asking) moveFocus(removeButton.current);
    wasAsking.current = asking;
  }, [asking]);
  const dateKey = customDateKey(workout);
  const date = calendar.weekdayDayMonth(dateKey);
  const separator = say("plan.calendar.separator");
  const rest = [
    ...(dateKey === props.todayDateKey ? [say("plan.calendar.workout.today")] : []),
    say("plan.calendar.custom.kind"),
  ];
  const close = () => actions?.close();
  return (
    <div
      className={SHEET_FRAME}
      role="dialog"
      aria-labelledby={headingId}
      data-custom-workout-sheet={workout.eventId}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)
        ) {
          close();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-ink-2">
          {props.offWeek ? (
            <button
              type="button"
              data-usage="calendar.custom.show-week"
              aria-label={say("plan.calendar.custom.showWeekOf", { date })}
              className="m-0 cursor-pointer border-0 bg-transparent p-0 font-sans text-xs text-brand underline underline-offset-2"
              onClick={() => {
                props.onGoToDay(dateKey);
                landFocus(heading.current);
              }}
            >
              {date}
            </button>
          ) : (
            date
          )}
          {rest.map((part) => separator + part).join("")}
        </span>
        <Button
          type="button"
          variant="outline"
          data-usage="calendar.custom.close"
          disabled={customBusy(state)}
          onClick={close}
        >
          {say("plan.calendar.workout.close")}
        </Button>
      </div>
      <h2
        ref={heading}
        id={headingId}
        tabIndex={-1}
        className="m-0 text-lg font-semibold wrap-anywhere text-ink focus:outline-none"
      >
        {facts.name}
      </h2>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-ink-2">
        <span>{text.duration(facts.durationSeconds)}</span>
        {facts.power === null ? null : <span>{text.power(facts.power)}</span>}
        <span>{say("plan.calendar.custom.madeInCoach")}</span>
        {state.gone ? (
          <NotOnIntervals afterPress={state.changed.kind === "outdated"} />
        ) : (
          <span className="inline-flex items-center gap-1.25 text-ok" data-custom-copy="on">
            <CloudCheck className="size-4 shrink-0" aria-hidden="true" />
            {say("plan.calendar.workout.onIntervals")}
          </span>
        )}
      </div>
      <ChangedPanel workout={workout} gone={state.gone} step={state.changed} actions={actions} />
      {facts.power === null || facts.steps.length === 0 ? null : (
        <PowerChart steps={facts.steps} power={facts.power} seconds={facts.durationSeconds} />
      )}
      {facts.steps.length === 0 && facts.description !== null ? (
        <p className="m-0 text-sm whitespace-pre-line wrap-anywhere text-ink">
          {facts.description}
        </p>
      ) : null}
      <Steps steps={facts.steps} />
      {state.remove.kind === "none" ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            data-usage="calendar.custom.ask-coach"
            onClick={() =>
              actions?.askCoach(
                say("plan.calendar.custom.askDraft", {
                  name: facts.name,
                  date: calendar.weekdayDateLong(dateKey),
                }),
              )
            }
          >
            {say("plan.calendar.custom.ask")}
          </Button>
          <Button
            ref={removeButton}
            type="button"
            variant="outline"
            data-usage="calendar.custom.remove"
            onClick={() => actions?.startRemove()}
          >
            {say("plan.calendar.custom.remove")}
          </Button>
        </div>
      ) : (
        <RemoveConfirm step={state.remove} actions={actions} />
      )}
    </div>
  );
}
