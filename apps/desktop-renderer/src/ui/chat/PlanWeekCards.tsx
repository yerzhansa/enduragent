import type {
  CoachCardDayWorkout,
  MissedWorkoutCard,
  WeekReviewCard,
} from "@enduragent/coach-contract";
import { useId, type ReactElement } from "react";
import { daysBetween } from "../../calendar/dates";
import type { CoachCardView } from "../../chat/coach-cards";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText } from "../calendar/calendar-text";
import { CardReceipt, CoachCardShell, dayEnded } from "./coach-card-shell";
import { dateKeyOf, useCardText, type CardText } from "./card-text";

interface Workout {
  readonly name: string;
  readonly durationS: number | null;
}

interface WorkoutCount {
  readonly done: number;
  readonly counted: number;
}

function workoutText(workout: Workout, text: CardText): string {
  return workout.durationS === null
    ? workout.name
    : text.say("chat.card.workoutDuration", {
        workout: workout.name,
        duration: text.duration(workout.durationS),
      });
}

function countText(count: WorkoutCount | null, text: CardText): string | null {
  return count === null
    ? null
    : text.say("chat.card.workoutCount", {
        done: text.integer(count.done),
        counted: text.integer(count.counted),
      });
}

function dayLabel(localDay: string, fromLocalDay: string, text: CardText): string {
  const dateKey = dateKeyOf(localDay);
  return daysBetween(dateKeyOf(fromLocalDay), dateKey) < 7
    ? text.shortWeekday(dateKey)
    : text.weekdayDayMonth(dateKey);
}

export function MissedWorkout(props: {
  readonly view: CoachCardView;
  readonly card: MissedWorkoutCard;
}): ReactElement {
  const text = useCardText();
  const actions = useEnduragentStore((store) => store.coachCardActions);
  const { card, view } = props;
  if (dayEnded(view)) {
    return (
      <CardReceipt cardType={card.cardType} answeredNow={false} tone="neutral">
        {text.say("chat.card.missedWorkout.collapsed", {
          day: text.weekdayDayMonth(dateKeyOf(card.localDay)),
        })}
      </CardReceipt>
    );
  }
  const workout = text.list(card.workouts.map((missed) => missed.name));
  const next = card.next;
  const ask = (draft: string) => () => actions?.askCoach(draft);
  return (
    <CoachCardShell
      cardType={card.cardType}
      eyebrow={text.say("chat.card.missedWorkout.eyebrow", { time: text.clock(view.occurredAtMs) })}
      title={text.say("chat.card.missedWorkout.title", {
        workouts: card.workouts.map((missed) => workoutText(missed, text)).join(" · "),
      })}
      facts={[
        {
          id: "this-week",
          label: text.say("chat.card.missedWorkout.thisWeek"),
          value: countText(card.week, text),
        },
        {
          id: "next-workout",
          label: text.say("chat.card.missedWorkout.next"),
          value:
            next === null
              ? null
              : text.say("chat.card.dayWorkout", {
                  day: dayLabel(next.localDay, view.localDay, text),
                  workout: workoutText(next, text),
                }),
        },
      ]}
      body={
        card.workouts.length === 1
          ? text.say("chat.card.missedWorkout.body")
          : text.say("chat.card.missedWorkout.bodyMany")
      }
      actions={[
        {
          id: "move-it",
          label: text.say("chat.card.missedWorkout.moveIt"),
          disabled: actions === null,
          onClick: ask(text.say("chat.card.missedWorkout.moveDraft", { workout })),
        },
        {
          id: "drop-it",
          label: text.say("chat.card.missedWorkout.dropIt"),
          disabled: actions === null,
          onClick: ask(text.say("chat.card.missedWorkout.dropDraft", { workout })),
        },
        {
          id: "swap-it",
          label: text.say("chat.card.missedWorkout.swapIt"),
          disabled: actions === null,
          onClick: ask(text.say("chat.card.missedWorkout.swapDraft", { workout })),
        },
      ]}
    />
  );
}

function NextWeek(props: {
  readonly workouts: readonly CoachCardDayWorkout[];
  readonly fromLocalDay: string;
  readonly text: CardText;
}): ReactElement {
  const id = useId();
  const { text } = props;
  return (
    <div data-slot="next-week" className="flex min-w-0 flex-col gap-1.5">
      <span id={id} className="text-xs text-ink-2">
        {text.say("chat.card.weekReview.nextWeek")}
      </span>
      <ul aria-labelledby={id} className="m-0 flex list-none flex-col gap-1 p-0">
        {props.workouts.map((workout, index) => (
          <li
            key={`${workout.localDay}:${index}`}
            className="flex min-w-0 justify-between gap-3 text-sm text-ink"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {text.say("chat.card.dayWorkout", {
                day: dayLabel(workout.localDay, props.fromLocalDay, text),
                workout: workout.name,
              })}
            </span>
            {workout.durationS === null ? null : (
              <span className="shrink-0 text-ink-2 tabular-nums">
                {text.duration(workout.durationS)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WeekReview(props: {
  readonly view: CoachCardView;
  readonly card: WeekReviewCard;
}): ReactElement {
  const text = useCardText();
  const calendarText = useCalendarText();
  const actions = useEnduragentStore((store) => store.coachCardActions);
  const { card, view } = props;
  const { facts, nextWeek } = card;
  return (
    <CoachCardShell
      cardType={card.cardType}
      eyebrow={text.say("chat.card.weekReview.eyebrow", { time: text.clock(view.occurredAtMs) })}
      title={text.say("chat.history.trainingWeek", {
        week: card.week,
        range: calendarText.weekRange(dateKeyOf(card.startDay), dateKeyOf(card.endDay)),
      })}
      facts={[
        {
          id: "workouts",
          label: text.say("chat.card.weekReview.workouts"),
          value: countText(facts.workouts, text),
        },
        {
          id: "time",
          label: text.say("chat.card.weekReview.time"),
          value:
            facts.time === null
              ? null
              : text.say("chat.card.weekReview.timeValue", {
                  done: text.compactDuration(facts.time.doneS),
                  planned: text.compactDuration(facts.time.plannedS),
                }),
        },
        {
          id: "load",
          label: text.say("chat.card.weekReview.load"),
          value: facts.load === null ? null : text.integer(facts.load),
        },
        {
          id: "form",
          label: text.say("chat.card.weekReview.form"),
          value:
            facts.form === null
              ? null
              : text.say("chat.card.weekReview.formValue", {
                  first: text.signed(facts.form.first),
                  last: text.signed(facts.form.last),
                }),
        },
      ]}
      body={card.body ?? text.say("chat.card.weekReview.fallback")}
      actions={[
        {
          id: "open-calendar",
          label: text.say("chat.card.weekReview.openCalendar"),
          disabled: actions === null,
          onClick: () => actions?.openCalendarWeek(dateKeyOf(nextWeek.startDay)),
        },
        {
          id: "ask-about-next-week",
          label: text.say("chat.card.weekReview.askAboutNextWeek"),
          disabled: actions === null,
          onClick: () => actions?.askCoach(text.say("chat.card.weekReview.askDraft")),
        },
      ]}
    >
      {nextWeek.workouts.length === 0 ? null : (
        <NextWeek workouts={nextWeek.workouts} fromLocalDay={nextWeek.startDay} text={text} />
      )}
    </CoachCardShell>
  );
}
