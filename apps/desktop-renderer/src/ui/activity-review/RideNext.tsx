import type { PlanCalendarRide, PlanCalendarRideWorkout } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { askCoachFrom, openFtpFrom } from "../../activity-review/ask-and-open";
import { rideNext, type RideNextCase } from "../../activity-review/ride-next";
import type { ActivityReviewRead } from "../../activity-review/rides";
import type { ActivityReviewActions } from "../../state/activity-review-slice";
import { useEnduragentStore } from "../../state/store";
import type { UsageControlId } from "../../usage-events/control-ids";
import { useReviewText } from "./review-text";

function NextCard(props: {
  readonly kind: Exclude<RideNextCase["kind"], "none">;
  readonly line: string;
  readonly button: string;
  readonly primary: boolean;
  readonly usage: UsageControlId;
  readonly onOpen: () => void;
}): ReactElement {
  const { say } = usePhrasebook();
  return (
    <section
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-card border border-line bg-surface px-4 py-3.5"
      aria-label={say("activity.review.next.title")}
      data-ride-next={props.kind}
    >
      <div className="flex min-w-0 flex-[1_1_13.75rem] flex-col gap-0.5">
        <span className="text-xs font-semibold text-brand">
          {say("activity.review.next.title")}
        </span>
        <p className="m-0 text-sm first-letter:uppercase">{props.line}</p>
      </div>
      <Button
        type="button"
        variant={props.primary ? "default" : "outline"}
        data-usage={props.usage}
        onClick={props.onOpen}
      >
        {props.button}
      </Button>
    </section>
  );
}

function WorkoutNext(props: {
  readonly workout: PlanCalendarRideWorkout;
  readonly day: "weekday" | "date";
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useReviewText();
  const calendar = useEnduragentStore((store) => store.calendarActions);
  const workout = props.workout;
  const day =
    props.day === "weekday"
      ? text.weekdayLong(workout.dateKey)
      : text.weekdayDayMonth(workout.dateKey);
  return (
    <NextCard
      kind="workout"
      usage="review.next.open-workout"
      line={
        workout.durationS === null || workout.race !== undefined
          ? say("activity.review.next.workoutNoLength", { day, name: workout.name })
          : say("activity.review.next.workout", {
              day,
              name: workout.name,
              duration: text.duration(workout.durationS),
            })
      }
      button={
        props.day === "weekday"
          ? say("activity.review.next.openDay", { weekday: day })
          : say("activity.review.next.openWorkout")
      }
      primary
      onOpen={() => calendar?.openWorkout(workout.planWorkoutId, workout.dateKey)}
    />
  );
}

export function RideNext(props: {
  readonly read: ActivityReviewRead;
  readonly ride: PlanCalendarRide;
  readonly actions: ActivityReviewActions | null;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useReviewText();
  const ftp = useEnduragentStore((store) => store.ftpPanel);
  const ftpActions = useEnduragentStore((store) => store.ftpActions);
  const next = rideNext(props.read, props.ride, ftp);
  switch (next.kind) {
    case "none":
      return null;
    case "workout":
      return <WorkoutNext workout={next.workout} day={next.day} />;
    case "ftp-test":
      return (
        <NextCard
          kind="ftp-test"
          usage="review.next.review-ftp"
          line={say("activity.review.next.ftpTest")}
          button={say("activity.review.next.reviewFtp")}
          primary
          onOpen={() => openFtpFrom("next-card", ftpActions)}
        />
      );
    case "no-plan":
      return (
        <NextCard
          kind="no-plan"
          usage="review.next.ask-for-plan"
          line={say("activity.review.next.noPlan")}
          button={say("activity.review.next.askPlan")}
          primary={false}
          onOpen={() =>
            askCoachFrom("next-card", props.actions, say("activity.review.next.askPlanDraft"))
          }
        />
      );
    case "race":
      return (
        <NextCard
          kind="race"
          usage="review.next.ask-for-goal"
          line={
            next.day === "today"
              ? say("activity.review.next.raceToday")
              : say("activity.review.next.raceOn", { date: text.weekdayDayMonth(next.dateKey) })
          }
          button={say("activity.review.next.planGoal")}
          primary
          onOpen={() =>
            askCoachFrom(
              "next-card",
              props.actions,
              say("activity.review.next.planGoalDraft", { name: next.name }),
            )
          }
        />
      );
  }
}
