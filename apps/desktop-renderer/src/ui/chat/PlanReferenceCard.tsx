import { usePhrasebook } from "@enduragent/i18n/react";
import type { CatalogKey } from "@enduragent/i18n";
import type { PlanChatCardReadModel, PlanReferenceSelection } from "@enduragent/coach-contract";
import type { ReactElement } from "react";
import { ArtifactCard, Button, EvidenceList, WorkoutList, type EvidenceItem } from "@enduragent/ui";
import { projectPlanChatCard } from "../../plan/chat-card";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText } from "../calendar/calendar-text";
import { WorkoutSteps, workoutWhy } from "../calendar/WorkoutContent";

const OPEN: Readonly<Record<PlanChatCardReadModel["kind"], CatalogKey>> = {
  active_plan_summary: "chat.planReference.openDetails",
  current_week: "chat.planReference.openCalendar",
  workout_detail: "chat.planReference.openWorkout",
};

type WorkoutCard = Extract<PlanChatCardReadModel, { readonly kind: "workout_detail" }>;

function WorkoutBody(props: {
  readonly card: WorkoutCard;
  readonly ftpWatts: number | null;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const text = useCalendarText();
  const card = props.card;
  const steps =
    card.content !== undefined ? (
      <WorkoutSteps content={card.content} watts={props.ftpWatts} />
    ) : (
      card.targets
    );
  const purpose = card.content !== undefined ? say(workoutWhy(card.content)) : card.purpose;
  const rows: EvidenceItem[] = [
    {
      id: "date",
      label: say("chat.planReference.date"),
      value: text.weekdayDayMonth(card.dateKey),
    },
    {
      id: "duration",
      label: say("chat.planReference.duration"),
      value:
        card.durationMinutes === null
          ? say("chat.planReference.unavailable")
          : say("chat.planReference.minutes", {
              minutes: format.number(card.durationMinutes, { useGrouping: false }),
            }),
    },
  ];
  if (steps !== null) {
    rows.push({ id: "steps", label: say("plan.calendar.workout.steps"), value: steps });
  }
  if (purpose !== null) {
    rows.push({ id: "purpose", label: say("chat.planReference.purpose"), value: purpose });
  }
  if (card.safetyGuardrail !== null) {
    rows.push({
      id: "guardrail",
      label: say("chat.planReference.safetyGuardrail"),
      value: card.safetyGuardrail,
    });
  }
  return (
    <EvidenceList
      label={say("chat.planReference.workout")}
      rows={rows}
      className="min-[560px]:[&_[role=row]]:grid-cols-[110px_minmax(0,1fr)]"
    />
  );
}

function CardBody(props: {
  readonly card: PlanChatCardReadModel;
  readonly ftpWatts: number | null;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const text = useCalendarText();
  const card = props.card;
  if (card.kind === "active_plan_summary") {
    return (
      <EvidenceList
        label={say("chat.planReference.currentPlan")}
        rows={[
          {
            id: "week",
            label: say("chat.planReference.currentWeek"),
            value: say("chat.planReference.weekProgress", {
              week: format.number(card.currentWeek, { useGrouping: false }),
              total: format.number(card.totalWeeks, { useGrouping: false }),
            }),
          },
          ...(card.phase === null
            ? []
            : [{ id: "phase", label: say("chat.planReference.phase"), value: card.phase }]),
          {
            id: "status",
            label: say("chat.planReference.status"),
            value:
              card.lifecycle === "active"
                ? say("chat.planReference.active")
                : say("chat.planReference.draft"),
          },
        ]}
      />
    );
  }
  if (card.kind === "current_week") {
    return (
      <WorkoutList
        label={say("chat.planReference.currentWeek")}
        empty={say("chat.planReference.emptyWeek")}
        rows={card.workouts.map((workout) => ({
          id: workout.id,
          when: text.weekdayDayMonth(workout.dateKey),
          title: workout.name,
          detail: workout.sport,
          status:
            workout.durationSeconds === null
              ? say("chat.planReference.durationUnavailable")
              : say("chat.planReference.minutes", {
                  minutes: format.number(Math.round(workout.durationSeconds / 60), {
                    useGrouping: false,
                  }),
                }),
        }))}
      />
    );
  }
  return <WorkoutBody card={card} ftpWatts={props.ftpWatts} />;
}

export function PlanReferenceCard(props: {
  readonly selection: PlanReferenceSelection;
}): ReactElement | null {
  const { say, format } = usePhrasebook();
  const surface = useEnduragentStore((state) => state.planSurface);
  const calendar = useEnduragentStore((state) => state.calendarActions);
  const plan =
    surface.status === "ready" && surface.value?.status === "ready" ? surface.value.plan : null;
  const card =
    surface.status !== "ready" || surface.value === null
      ? null
      : projectPlanChatCard(props.selection, surface.value);
  if (card === null) return null;

  const open = (): void => {
    if (card.kind === "active_plan_summary") calendar?.openDetails(card.planId);
    else if (card.kind === "workout_detail") calendar?.openWorkout(card.workoutId, card.dateKey);
    else calendar?.openThisWeek();
  };

  return (
    <ArtifactCard
      className={`mt-4 min-w-0 ${card.kind === "workout_detail" ? "w-[520px] max-w-full" : "max-w-[520px]"}`}
      eyebrow={
        card.kind === "active_plan_summary"
          ? say("chat.planReference.currentPlan")
          : card.kind === "current_week"
            ? say("chat.planReference.currentWeek")
            : say("chat.planReference.workout")
      }
      title={
        card.kind === "current_week"
          ? say("chat.planReference.weekTitle", {
              week: format.number(card.weekNumber, { useGrouping: false }),
              total: format.number(card.totalWeeks, { useGrouping: false }),
            })
          : card.title
      }
      summary={
        card.kind === "active_plan_summary" && plan?.goal.length === 0
          ? say("chat.planReference.noGoal")
          : (card.summary ?? undefined)
      }
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={calendar === null}
          onClick={open}
        >
          {say(OPEN[card.kind])}
        </Button>
      }
    >
      <CardBody card={card} ftpWatts={plan?.ftpWatts ?? null} />
    </ArtifactCard>
  );
}
