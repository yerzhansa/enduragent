import {
  KnownCoachCardResolutionSchema,
  type KnownCoachCardResolution,
  type TimelinePageItem,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { useLayoutEffect, useRef, type ReactElement } from "react";
import { useEnduragentStore } from "../../../state/store";
import { useCalendarText } from "../../calendar/calendar-text";
import type { ReceiptTone } from "../../kit-next/timeline";
import { CardLine } from "../cards/CardShell";
import { takeOwedFocus } from "../line-focus";
import { useWorkoutText } from "./text";

type Decided = Extract<KnownCoachCardResolution, { answer: "workout-sent" | "workout-canceled" }>;
type Decision = Decided["workouts"][number];

const SENT: Readonly<Record<Decision["change"], CatalogKey>> = {
  create: "coachChat.workout.decided.sent",
  change: "coachChat.workout.decided.changed",
  delete: "coachChat.workout.decided.deleted",
};

const NOT_SENT: Readonly<Record<Decision["change"], CatalogKey>> = {
  create: "coachChat.workout.decided.notSent",
  change: "coachChat.workout.decided.notChanged",
  delete: "coachChat.workout.decided.notDeleted",
};

function decided(item: TimelinePageItem): Decided | null {
  if (item.entry.kind !== "card-resolved") return null;
  const parsed = KnownCoachCardResolutionSchema.safeParse(item.entry.resolution);
  if (!parsed.success) return null;
  const { data } = parsed;
  return data.answer === "workout-sent" || data.answer === "workout-canceled" ? data : null;
}

function useLines(workouts: readonly Decision[]): [ReceiptTone, string][] {
  const { say, day } = useWorkoutText();
  const { list } = useCalendarText();
  const named = ({ name, date }: Decision) =>
    say("coachChat.workout.decided.named", { name, date: day(date) });
  const sent = workouts.filter((workout) => workout.sent === true);
  const notSent = workouts.filter((workout) => workout.sent === false);
  const lines: [ReceiptTone, string][] = [];
  const [only] = workouts;
  if (only !== undefined && workouts.length === 1) {
    if (only.sent === true)
      lines.push(["success", say(SENT[only.change], { workout: named(only) })]);
    if (only.sent === false) {
      const workoutsText = only.change === "create" ? only.name : named(only);
      lines.push(["neutral", say(NOT_SENT[only.change], { workouts: workoutsText })]);
    }
  } else if (sent.length > 0) {
    const done = say("coachChat.workout.decided.sentSome", {
      done: sent.length,
      count: workouts.length,
    });
    const rest =
      notSent.length === 0
        ? ""
        : ` ${say("coachChat.workout.decided.notSent", { workouts: list(notSent.map(named)) })}`;
    lines.push([sent.length === workouts.length ? "success" : "warning", `${done}${rest}`]);
  } else if (notSent.length > 0) {
    lines.push([
      "neutral",
      say("coachChat.workout.decided.notSent", { workouts: list(notSent.map(named)) }),
    ]);
  }
  for (const workout of workouts) {
    if (workout.sent === "unknown") {
      lines.push([
        "warning",
        say("coachChat.workout.decided.noAnswer", { workouts: named(workout) }),
      ]);
    }
  }
  for (const workout of workouts) {
    if (workout.isTwice === true) {
      lines.push(["warning", say("coachChat.workout.decided.twice", { workout: named(workout) })]);
    }
  }
  return lines;
}

function OpenCalendar(props: { readonly workout: Decision }): ReactElement {
  const { say } = useWorkoutText();
  const actions = useEnduragentStore((store) => store.calendarCustomWorkoutActions);
  const { date, name } = props.workout;
  return (
    <button
      type="button"
      className="cursor-pointer border-0 bg-transparent p-0 text-sm text-brand underline underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      data-open-calendar={date}
      data-usage="chat.workout.open-calendar"
      onClick={() => actions?.showInCalendar(date, name)}
    >
      {say("coachChat.workout.openCalendar")}
    </button>
  );
}

function Lines(props: {
  readonly cardId: string;
  readonly workouts: readonly Decision[];
}): ReactElement {
  const { cardId } = props;
  const first = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => takeOwedFocus(cardId, first.current), [cardId]);
  const shown = props.workouts.find(
    (workout) => workout.sent === true && workout.change !== "delete",
  );
  return (
    <div className="grid gap-1">
      {useLines(props.workouts).map(([tone, line], index) => (
        <CardLine
          key={line}
          card="workout"
          tone={tone}
          line={
            index === 0
              ? {
                  ref: first,
                  tabIndex: -1,
                  className: "focus:outline-none",
                  "data-workout-line": cardId,
                  "data-focus-line": cardId,
                }
              : undefined
          }
        >
          {line}
          {index === 0 && shown !== undefined ? (
            <>
              {" "}
              <OpenCalendar workout={shown} />
            </>
          ) : null}
        </CardLine>
      ))}
    </div>
  );
}

export function WorkoutEntry(props: { readonly item: TimelinePageItem }): ReactElement | null {
  const { entry } = props.item;
  const result = decided(props.item);
  if (result === null || entry.kind !== "card-resolved") return null;
  return <Lines cardId={entry.cardId} workouts={result.workouts} />;
}
