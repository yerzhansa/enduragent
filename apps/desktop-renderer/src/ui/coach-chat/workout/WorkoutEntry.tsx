import {
  KnownCoachCardResolutionSchema,
  type KnownCoachCardResolution,
  type TimelinePageItem,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import type { ReactElement } from "react";
import { useCalendarText } from "../../calendar/calendar-text";
import type { ReceiptTone } from "../../kit-next/timeline";
import { CardLine } from "../cards/CardShell";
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

function Lines(props: { readonly workouts: readonly Decision[] }): ReactElement {
  return (
    <div className="grid gap-1">
      {useLines(props.workouts).map(([tone, line]) => (
        <CardLine key={line} card="workout" tone={tone}>
          {line}
        </CardLine>
      ))}
    </div>
  );
}

/** A workout card entry in the conversation. Only its result shows: the live card has its own row. */
export function WorkoutEntry(props: { readonly item: TimelinePageItem }): ReactElement | null {
  const result = decided(props.item);
  return result === null ? null : <Lines workouts={result.workouts} />;
}
