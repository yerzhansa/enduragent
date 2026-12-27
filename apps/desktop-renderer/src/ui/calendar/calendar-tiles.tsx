import type {
  CustomWorkout,
  PlanCalendarActivity,
  PlanCalendarKeptWorkout,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { cn } from "@enduragent/ui";
import type { ReactElement } from "react";
import { useWorkoutText } from "../coach-chat/workout/text";
import type { CalendarText } from "./calendar-text";
import { CARD, CardBody, FRAME, OPENS } from "./calendar-card";

export function ActivityCard(props: {
  readonly activity: PlanCalendarActivity;
  readonly withPlan: boolean;
  readonly reviewable: boolean;
  readonly text: CalendarText;
  readonly onOpen: (activityId: string) => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const { activity, text } = props;
  const name = activity.name ?? say("plan.calendar.activity.untitled");
  const parts = [
    activity.durationS === null ? null : text.duration(activity.durationS),
    activity.distanceM === null || activity.distanceM < 500
      ? null
      : text.kilometres(activity.distanceM),
  ].filter((part): part is string => part !== null);
  const className = cn(
    CARD,
    "border",
    props.withPlan ? "border-line-2 bg-sunk" : "border-sunk bg-sunk",
    props.reviewable && OPENS,
  );
  const body = (
    <>
      <span className="font-semibold text-ink">{name}</span>
      {parts.length === 0 ? null : (
        <span className="text-ink-2">{parts.join(say("plan.calendar.separator"))}</span>
      )}
      {props.withPlan ? (
        <span className="text-ink-2">{say("plan.calendar.activity.extra")}</span>
      ) : null}
    </>
  );
  return props.reviewable ? (
    <button
      type="button"
      className={className}
      data-activity-id={activity.activityId}
      data-usage="calendar.activity.open"
      aria-label={say("plan.calendar.activity.open", {
        name,
        day: text.weekdayDayMonth(activity.dateKey),
      })}
      onClick={() => props.onOpen(activity.activityId)}
    >
      {body}
    </button>
  ) : (
    <div className={className} data-activity-id={activity.activityId}>
      {body}
    </div>
  );
}

export function KeptCard(props: {
  readonly workout: PlanCalendarKeptWorkout;
  readonly text: CalendarText;
}): ReactElement {
  const { say } = usePhrasebook();
  const { workout, text } = props;
  return (
    <div className={cn(CARD, FRAME.sent)} data-kept-workout-id={workout.planWorkoutId}>
      <CardBody
        name={workout.name}
        look={{
          frame: "sent",
          detail: workout.durationS === null ? null : text.duration(workout.durationS),
          status: { tone: "muted", text: say("plan.calendar.copy.keptAsYours") },
          opens: false,
        }}
      />
    </div>
  );
}

export function CustomCard(props: {
  readonly workout: CustomWorkout;
  readonly selected: boolean;
  readonly marked: boolean;
  readonly onOpen: (eventId: number) => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useWorkoutText();
  const { workout } = props;
  return (
    <button
      type="button"
      className={cn(
        CARD,
        FRAME.sent,
        OPENS,
        props.marked && "border-brand",
        props.selected && "outline-2 outline-offset-1 outline-brand",
      )}
      data-usage="calendar.custom.open"
      data-custom-event-id={workout.eventId}
      data-highlighted={props.marked ? "" : undefined}
      aria-haspopup="dialog"
      aria-expanded={props.selected}
      onClick={() => props.onOpen(workout.eventId)}
    >
      <span className="self-start rounded-chip bg-brand-soft px-1 font-semibold text-brand">
        {say("plan.calendar.custom.customBadge")}
      </span>
      <CardBody
        name={workout.facts.name}
        look={{
          frame: "sent",
          detail: text.duration(workout.facts.durationSeconds),
          status: null,
          opens: true,
        }}
      />
    </button>
  );
}
