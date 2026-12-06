import type {
  PlanCalendarLifeHappened,
  PlanCalendarWasPlanned,
  PlanCalendarWorkout,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { cn } from "@enduragent/ui";
import type { ReactElement } from "react";
import type { PlanCalendarRead } from "../../calendar/grid";
import { wasOf } from "../../calendar/life-happened";
import type { CalendarText } from "./calendar-text";
import { CARD, CardBody, FRAME, OPEN_TODAY, OPENS, type WorkoutLook } from "./calendar-card";
import { LifeHappenedCard } from "./LifeHappenedCard";

type Say = ReturnType<typeof usePhrasebook>["say"];

export function withWas(
  look: WorkoutLook,
  workout: PlanCalendarWorkout,
  was: PlanCalendarWasPlanned | undefined,
  say: Say,
  text: CalendarText,
): { readonly look: WorkoutLook; readonly was: string | null } {
  const outcome = workout.outcome.kind;
  if (was === undefined || (outcome !== "planned" && outcome !== "not-synced-yet")) {
    return { look, was: null };
  }
  if (was.name !== workout.name) {
    return { look, was: say("plan.calendar.lifeHappened.card.wasName", { name: was.name }) };
  }
  return {
    look:
      look.detail === null
        ? look
        : {
            ...look,
            detail: say("plan.calendar.lifeHappened.card.rideWas", {
              duration: look.detail,
              was: text.duration(was.durationS),
            }),
          },
    was: null,
  };
}

export interface TodayTrigger {
  readonly read: PlanCalendarRead;
  readonly view: PlanCalendarLifeHappened;
}

export function wasProps(
  read: PlanCalendarRead,
  workout: PlanCalendarWorkout,
  today: PlanCalendarLifeHappened | null,
): { was?: PlanCalendarWasPlanned; today?: TodayTrigger } {
  const was = wasOf(read, workout.id);
  return {
    ...(was === undefined ? {} : { was }),
    ...(today !== null && today.planWorkoutId === workout.id
      ? { today: { read, view: today } }
      : {}),
  };
}

export function OffTodayCard(props: {
  readonly read: PlanCalendarRead;
  readonly view: PlanCalendarLifeHappened;
  readonly text: CalendarText;
}): ReactElement {
  const { say } = usePhrasebook();
  const { view, text } = props;
  const detail =
    view.applied?.now.kind === "pool"
      ? say("plan.calendar.lifeHappened.card.poolWas", { name: view.original.name })
      : say("plan.calendar.lifeHappened.card.restWas", {
          name: view.original.name,
          duration: text.duration(view.original.durationS),
        });
  return (
    <LifeHappenedCard
      read={props.read}
      view={view}
      workout={undefined}
      trigger={{ type: "button", className: cn(CARD, FRAME.sent, OPENS, OPEN_TODAY) }}
      onDetails={null}
    >
      <CardBody
        name={say("plan.calendar.lifeHappened.card.rest")}
        look={{ frame: "sent", detail, status: null, opens: false }}
      />
    </LifeHappenedCard>
  );
}
