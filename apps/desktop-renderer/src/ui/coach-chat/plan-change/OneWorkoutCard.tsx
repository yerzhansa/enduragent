import type { ChatPlan, DecidedPlanChange, PlanChangeModel } from "@enduragent/coach-contract";
import { useId, useRef, type ReactElement } from "react";
import { daysBetween } from "../../../calendar/dates";
import { dateKeyOf } from "../../../coach-chat/rows";
import { useEnduragentStore } from "../../../state/store";
import { CardLine, CardShell } from "../cards/CardShell";
import { useCardText } from "../cards/text";
import { PausedNote } from "./ChangeNote";
import type { Outcome, PlanChangeCommands } from "./commands";
import { useHoldOnClose } from "../line-focus";
import { focusTextBox, useArrivalFocus } from "./focus";
import { oneWorkoutChange, REFUSED_LINES, type OneWorkoutChange } from "./text";

function useGoesToIntervals(plan: ChatPlan, date: string): boolean {
  const today = useEnduragentStore((store) => store.coachChat.state?.today ?? null);
  const active = plan.active;
  if (!plan.calendarConnected || active === null || today === null) return false;
  const weekOf = (day: string): number | null => {
    const offset = daysBetween(dateKeyOf(active.start), dateKeyOf(day));
    const week = Math.floor(offset / 7);
    return offset < 0 || week >= active.weeks ? null : week;
  };
  const current = dateKeyOf(today) < dateKeyOf(active.start) ? 0 : weekOf(today);
  const week = weekOf(date);
  return current !== null && week !== null && (week === current || week === current + 1);
}

export function OneWorkoutCard(props: {
  readonly change: PlanChangeModel;
  readonly plan: ChatPlan;
  readonly commands: PlanChangeCommands;
}): ReactElement | null {
  const text = useCardText();
  const { change, plan, commands } = props;
  const heading = useRef<HTMLHeadingElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useHoldOnClose(card);
  useArrivalFocus(change.changeId, heading);
  const pauseId = useId();
  const one = oneWorkoutChange(change);
  const toIntervals = useGoesToIntervals(plan, one?.date ?? "");
  const notNowFailed = useEnduragentStore((store) => {
    const mark = store.coachChat.actions["plan-change-command:not-now"];
    return mark !== undefined && mark !== "busy";
  });
  if (one === null) return null;
  const closed = (outcome: Outcome) => outcome === "done" && focusTextBox(card.current);
  const paused = plan.changesPaused !== null;
  const error =
    commands.outcome === "failed"
      ? text.say(
          commands.refused === null
            ? "coachChat.planChange.applyFailed"
            : REFUSED_LINES[commands.refused],
        )
      : notNowFailed
        ? text.say("coachChat.card.answerFailed")
        : null;
  return (
    <CardShell
      ref={card}
      card="plan-change"
      eyebrow={text.say("coachChat.planChange.oneWorkout.eyebrow")}
      title={text.say("coachChat.planChange.oneWorkout.title", {
        day: text.weekday(one.date),
        workout: one.name,
        duration: text.minutes(one.afterMinutes),
      })}
      titleRef={heading}
      busy={commands.busy}
      actions={[
        {
          id: "approve",
          label: text.say("coachChat.planChange.oneWorkout.approve"),
          emphasis: "primary",
          disabled: commands.busy || paused,
          describedBy: paused ? pauseId : undefined,
          onClick: () => void commands.apply(change).then(closed),
        },
        {
          id: "not-now",
          label: text.say("coachChat.planChange.oneWorkout.notNow"),
          disabled: commands.busy,
          onClick: () => void commands.notNow(change).then(closed),
        },
      ]}
      error={error}
    >
      <div className="flex min-w-0 items-baseline justify-between gap-3 border-y border-line py-3 text-sm">
        <span className="min-w-0 wrap-anywhere text-ink-2">
          {text.say("coachChat.planChange.oneWorkout.row", {
            date: text.weekdayDayMonth(one.date),
            workout: one.name,
          })}
        </span>
        <span className="shrink-0 font-semibold text-ink tabular-nums">
          {text.say("coachChat.planChange.oneWorkout.difference", {
            before: text.minutes(one.beforeMinutes),
            after: text.minutes(one.afterMinutes),
          })}
        </span>
      </div>
      {toIntervals ? (
        <p className="m-0 text-sm">{text.say("coachChat.planChange.oneWorkout.intervals")}</p>
      ) : null}
      <PausedNote id={pauseId} paused={paused} outcome={commands.outcome} />
    </CardShell>
  );
}

export function OneWorkoutLine(props: {
  readonly change: DecidedPlanChange;
  readonly one: OneWorkoutChange;
  readonly plan: ChatPlan;
  readonly undo: ReactElement | null;
  readonly written: boolean | null;
}): ReactElement {
  const text = useCardText();
  const { change, one, plan } = props;
  const expected = useGoesToIntervals(plan, one.date);
  const toIntervals = props.written ?? expected;
  const day = text.weekday(one.date);
  if (change.status === "cancelled") {
    return (
      <CardLine card="plan-change" tone="neutral">
        {text.say("coachChat.planChange.oneWorkout.notApplied", {
          day,
          workout: one.name,
          duration: text.minutes(one.beforeMinutes),
        })}
      </CardLine>
    );
  }
  const values = { day, workout: one.name, duration: text.minutes(one.afterMinutes) };
  return (
    <CardLine card="plan-change" tone="success" action={props.undo}>
      {toIntervals
        ? text.say("coachChat.planChange.oneWorkout.approved", values)
        : text.say("coachChat.planChange.oneWorkout.approvedLocal", values)}
    </CardLine>
  );
}
