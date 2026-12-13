import type { PlanReferenceSelection, PlanWorkoutReadModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { useEnduragentStore } from "../../../state/store";
import { useCalendarText } from "../../calendar/calendar-text";
import { WorkoutSteps, workoutWhy } from "../../calendar/WorkoutContent";
import { CardShell } from "../cards/CardShell";
import { FactRow, FactTable, WorkoutLine, WorkoutLines } from "../cards/PlanCards";

function useMinutes(): (seconds: number | null) => string {
  const { say, format } = usePhrasebook();
  return (seconds) =>
    seconds === null
      ? say("coachChat.planReference.durationUnavailable")
      : say("coachChat.planReference.minutes", {
          minutes: format.number(Math.round(seconds / 60), { useGrouping: false }),
        });
}

function OneWorkout(props: {
  readonly workout: PlanWorkoutReadModel;
  readonly ftpWatts: number | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const minutes = useMinutes();
  const calendar = useEnduragentStore((store) => store.calendarActions);
  const { workout } = props;
  const purpose =
    workout.content === undefined ? (workout.purpose ?? null) : say(workoutWhy(workout.content));
  return (
    <CardShell
      card="plan-workout"
      eyebrow={say("coachChat.planReference.workout")}
      title={workout.name}
      facts={[
        {
          id: "date",
          label: say("coachChat.planReference.date"),
          value: text.weekdayDayMonth(workout.dateKey),
        },
        {
          id: "duration",
          label: say("coachChat.planReference.duration"),
          value: minutes(workout.durationSeconds),
        },
        { id: "purpose", label: say("coachChat.planReference.purpose"), value: purpose },
        {
          id: "guardrail",
          label: say("coachChat.planReference.safetyGuardrail"),
          value: workout.safetyGuardrail ?? null,
        },
      ]}
      actions={[
        {
          id: "open",
          label: say("coachChat.planReference.openWorkout"),
          disabled: calendar === null,
          onClick: () => calendar?.openWorkout(workout.id, workout.dateKey),
        },
      ]}
    >
      {workout.content === undefined ? (
        workout.targets == null ? null : (
          <p className="m-0 text-sm text-ink">{workout.targets}</p>
        )
      ) : (
        <WorkoutSteps content={workout.content} watts={props.ftpWatts} />
      )}
    </CardShell>
  );
}

export function PlanReference(props: {
  readonly reference: PlanReferenceSelection;
}): ReactElement | null {
  const { say, format } = usePhrasebook();
  const text = useCalendarText();
  const minutes = useMinutes();
  const planning = useEnduragentStore((store) => store.planSurface.value);
  const calendar = useEnduragentStore((store) => store.calendarActions);
  const { reference } = props;
  if (planning?.status !== "ready" || planning.plan.id !== reference.planId) return null;
  const { plan } = planning;
  const number = (value: number) => format.number(value, { useGrouping: false });

  if (reference.kind === "workout_detail") {
    const workout = plan.workouts.find(({ id }) => id === reference.workoutId);
    return workout === undefined ? null : (
      <OneWorkout workout={workout} ftpWatts={plan.ftpWatts ?? null} />
    );
  }
  if (reference.kind === "current_week") {
    if (plan.currentWeek !== reference.weekNumber) return null;
    return (
      <CardShell
        card="plan-week"
        eyebrow={say("coachChat.planReference.currentWeek")}
        title={say("coachChat.planReference.weekTitle", {
          week: number(reference.weekNumber),
          total: number(plan.totalWeeks),
        })}
        actions={[
          {
            id: "open",
            label: say("coachChat.planReference.openCalendar"),
            disabled: calendar === null,
            onClick: () => calendar?.openThisWeek(),
          },
        ]}
      >
        {plan.workouts.length === 0 ? (
          <p className="m-0 text-sm text-ink-2">{say("coachChat.planReference.emptyWeek")}</p>
        ) : (
          <WorkoutLines label={say("coachChat.planReference.currentWeek")}>
            {plan.workouts.map((workout) => (
              <WorkoutLine
                key={workout.id}
                when={text.weekdayDayMonth(workout.dateKey)}
                name={workout.name}
                detail={workout.sport}
                duration={minutes(workout.durationSeconds)}
              />
            ))}
          </WorkoutLines>
        )}
      </CardShell>
    );
  }
  if (plan.currentWeek === null) return null;
  return (
    <CardShell
      card="plan-summary"
      eyebrow={say("coachChat.planReference.currentPlan")}
      title={plan.name}
      actions={[
        {
          id: "open",
          label: say("coachChat.planReference.openDetails"),
          disabled: calendar === null,
          onClick: () => calendar?.openDetails(plan.id),
        },
      ]}
    >
      <FactTable label={say("coachChat.planReference.currentPlan")}>
        <FactRow label={say("coachChat.planReference.currentWeek")}>
          {say("coachChat.planReference.weekProgress", {
            week: number(plan.currentWeek),
            total: number(plan.totalWeeks),
          })}
        </FactRow>
        {plan.phase === null ? null : (
          <FactRow label={say("coachChat.planReference.phase")}>{plan.phase}</FactRow>
        )}
        <FactRow label={say("coachChat.planReference.status")}>
          {say(
            plan.lifecycle === "active"
              ? "coachChat.planReference.active"
              : "coachChat.planReference.draft",
          )}
        </FactRow>
      </FactTable>
    </CardShell>
  );
}
