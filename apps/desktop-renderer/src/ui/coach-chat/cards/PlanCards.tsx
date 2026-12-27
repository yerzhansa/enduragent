import type {
  MissedWorkoutCard,
  PlanHandoffSuggestion,
  WeekReviewCard,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { cn } from "@enduragent/ui";
import type { ReactElement, ReactNode } from "react";
import { daysBetween } from "../../../calendar/dates";
import { dateKeyOf } from "../../../coach-chat/rows";
import { useEnduragentStore } from "../../../state/store";
import { useCalendarText } from "../../calendar/calendar-text";
import { CardLine, CardShell, CardText } from "./CardShell";
import { askFromCard, cardAnswered, useCardShown } from "./usage";
import { useCardText, useDayPassed, type CardText as Text, type CardView } from "./text";

interface Workout {
  readonly name: string;
  readonly durationS: number | null;
}

export function WorkoutLine(props: {
  readonly when: string;
  readonly name: string;
  readonly detail?: string | null;
  readonly duration: string | null;
}): ReactElement {
  return (
    <li className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line py-2.25 text-sm">
      <span className="text-ink-2">{props.when}</span>
      <span className="min-w-0 wrap-anywhere">
        <span className="block font-medium">{props.name}</span>
        {props.detail == null ? null : (
          <span className="block text-xs text-ink-2">{props.detail}</span>
        )}
      </span>
      <span className="tabular-nums">{props.duration}</span>
    </li>
  );
}

export function WorkoutLines(props: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <ul aria-label={props.label} className="m-0 list-none border-t border-line p-0">
      {props.children}
    </ul>
  );
}

export function FactTable(props: {
  readonly label?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div role="table" aria-label={props.label} className="border-t border-line">
      {props.children}
    </div>
  );
}

export function FactRow(props: {
  readonly label: string;
  readonly children: ReactNode;
  readonly className?: string;
}): ReactElement {
  return (
    <div
      role="row"
      className={cn(
        "grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-start gap-3 border-b border-line py-2.25 max-md:grid-cols-1 max-md:gap-1",
        props.className,
      )}
    >
      <span role="rowheader" className="pt-0.5 text-xs text-ink-2 wrap-anywhere">
        {props.label}
      </span>
      <span
        role="cell"
        className="text-right text-sm font-medium wrap-anywhere text-ink tabular-nums max-md:text-left"
      >
        {props.children}
      </span>
    </div>
  );
}

function workoutText(workout: Workout, text: Text): string {
  return workout.durationS === null
    ? workout.name
    : text.say("coachChat.card.workoutDuration", {
        workout: workout.name,
        duration: text.duration(workout.durationS),
      });
}

function countText(count: { done: number; counted: number } | null, text: Text): string | null {
  return count === null
    ? null
    : text.say("coachChat.card.workoutCount", {
        done: text.integer(count.done),
        counted: text.integer(count.counted),
      });
}

function dayLabel(localDay: string, fromLocalDay: string, text: Text): string {
  return daysBetween(dateKeyOf(fromLocalDay), dateKeyOf(localDay)) < 7
    ? text.shortWeekday(localDay)
    : text.weekdayDayMonth(localDay);
}

export function MissedWorkout(props: {
  readonly view: CardView;
  readonly card: MissedWorkoutCard;
}): ReactElement {
  const text = useCardText();
  const { card, view } = props;
  const dayPassed = useDayPassed(view.localDay);
  useCardShown(card.cardType, view.cardId, !dayPassed);
  if (dayPassed) {
    return (
      <CardLine card={card.cardType} tone="neutral">
        {text.say("coachChat.card.missedWorkout.collapsed", {
          day: text.shortWeekday(card.localDay),
        })}
      </CardLine>
    );
  }
  const workout = text.list(card.workouts.map(({ name }) => name));
  const { next } = card;
  const ask = (answer: "move-it" | "drop-it" | "swap-it", key: Parameters<Text["say"]>[0]) => () =>
    askFromCard(card.cardType, answer, text.say(key, { workout }));
  return (
    <CardShell
      card={card.cardType}
      eyebrow={text.say("coachChat.card.missedWorkout.eyebrow", {
        time: text.clock(view.occurredAtMs),
      })}
      title={text.say("coachChat.card.missedWorkout.title", {
        workouts: card.workouts.map((missed) => workoutText(missed, text)).join(" · "),
      })}
      facts={[
        {
          id: "this-week",
          label: text.say("coachChat.card.missedWorkout.thisWeek"),
          value: countText(card.week, text),
        },
        {
          id: "next-workout",
          label: text.say("coachChat.card.missedWorkout.next"),
          value:
            next === null
              ? null
              : text.say("coachChat.card.dayWorkout", {
                  day: dayLabel(next.localDay, view.localDay, text),
                  workout: workoutText(next, text),
                }),
        },
      ]}
      actions={[
        {
          id: "move-it",
          label: text.say("coachChat.card.missedWorkout.moveIt"),
          emphasis: "primary",
          onClick: ask("move-it", "coachChat.card.missedWorkout.moveDraft"),
        },
        {
          id: "drop-it",
          label: text.say("coachChat.card.missedWorkout.dropIt"),
          onClick: ask("drop-it", "coachChat.card.missedWorkout.dropDraft"),
        },
        {
          id: "swap-it",
          label: text.say("coachChat.card.missedWorkout.swapIt"),
          onClick: ask("swap-it", "coachChat.card.missedWorkout.swapDraft"),
        },
      ]}
    >
      <CardText>
        {text.say(
          card.workouts.length === 1
            ? "coachChat.card.missedWorkout.body"
            : "coachChat.card.missedWorkout.bodyMany",
        )}
      </CardText>
    </CardShell>
  );
}

export function WeekReview(props: {
  readonly view: CardView;
  readonly card: WeekReviewCard;
}): ReactElement {
  const text = useCardText();
  const calendarText = useCalendarText();
  const calendar = useEnduragentStore((store) => store.calendarActions);
  const { card, view } = props;
  const { facts, nextWeek } = card;
  useCardShown(card.cardType, view.cardId, true);
  return (
    <CardShell
      card={card.cardType}
      eyebrow={text.say("coachChat.card.weekReview.eyebrow", {
        time: text.clock(view.occurredAtMs),
      })}
      title={text.say("coachChat.history.trainingWeek", {
        week: card.week,
        range: calendarText.weekRange(dateKeyOf(card.startDay), dateKeyOf(card.endDay)),
      })}
      facts={[
        {
          id: "workouts",
          label: text.say("coachChat.card.weekReview.workouts"),
          value: countText(facts.workouts, text),
        },
        {
          id: "time",
          label: text.say("coachChat.card.weekReview.time"),
          value:
            facts.time === null
              ? null
              : text.say("coachChat.card.weekReview.timeValue", {
                  done: text.compactDuration(facts.time.doneS),
                  planned: text.compactDuration(facts.time.plannedS),
                }),
        },
        {
          id: "load",
          label: text.say("coachChat.card.weekReview.load"),
          value: facts.load === null ? null : text.integer(facts.load),
        },
        {
          id: "form",
          label: text.say("coachChat.card.weekReview.form"),
          value:
            facts.form === null
              ? null
              : text.say("coachChat.card.weekReview.formValue", {
                  first: text.signed(facts.form.first),
                  last: text.signed(facts.form.last),
                }),
        },
      ]}
      actions={[
        {
          id: "open-calendar",
          label: text.say("coachChat.card.weekReview.openCalendar"),
          disabled: calendar === null,
          onClick: () => {
            cardAnswered(card.cardType, "open-calendar");
            useEnduragentStore.getState().setActiveView("calendar");
            calendar?.showWeekOf(dateKeyOf(nextWeek.startDay));
          },
        },
        {
          id: "ask-about-next-week",
          label: text.say("coachChat.card.weekReview.askAboutNextWeek"),
          onClick: () =>
            askFromCard(
              card.cardType,
              "ask-about-next-week",
              text.say("coachChat.card.weekReview.askDraft"),
            ),
        },
      ]}
    >
      {nextWeek.workouts.length === 0 ? null : (
        <WorkoutLines label={text.say("coachChat.card.weekReview.nextWeek")}>
          {nextWeek.workouts.map((workout, index) => (
            <WorkoutLine
              key={`${workout.localDay}:${index}`}
              when={dayLabel(workout.localDay, nextWeek.startDay, text)}
              name={workout.name}
              duration={workout.durationS === null ? null : text.duration(workout.durationS)}
            />
          ))}
        </WorkoutLines>
      )}
      <CardText>{card.body ?? text.say("coachChat.card.weekReview.fallback")}</CardText>
    </CardShell>
  );
}

export function PlanHandoff({
  handoff,
}: {
  readonly handoff: PlanHandoffSuggestion;
}): ReactElement {
  const { say } = usePhrasebook();
  return (
    <CardShell card="plan-handoff" eyebrow={say("coachChat.handoff.eyebrow")} title={handoff.title}>
      <p className="m-0 text-sm text-ink-2">{say("coachChat.handoff.body")}</p>
    </CardShell>
  );
}
