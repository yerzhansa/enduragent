import type { ChatPlan } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { CardShell } from "../cards/CardShell";
import { PausedNote } from "./ChangeNote";
import { usePlanChangeCommands } from "./commands";
import { markArrivalFrom } from "./focus";
import { KeepFocusButton } from "../../kit-next/keep-focus";

const ROW =
  "grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-center gap-3 border-b border-line py-2.25 last:border-b-0 max-md:grid-cols-1 max-md:gap-1";

export function TodayChoice({ plan }: { readonly plan: ChatPlan }): ReactElement | null {
  const { say, format } = usePhrasebook();
  const commands = usePlanChangeCommands(plan);
  const choice = plan.active?.todayChoice ?? null;
  if (choice === null) return null;
  const paused = plan.changesPaused !== null;
  return (
    <CardShell
      card="today-choice"
      eyebrow={say("coachChat.planChange.todayEyebrow")}
      title={say("coachChat.planChange.chooseWorkout")}
      busy={commands.busy}
      error={commands.outcome === "failed" ? say("coachChat.actionFailed") : null}
    >
      <ul className="m-0 grid list-none border-t border-line p-0">
        {choice.eligible.map((workout) => (
          <li key={workout.workoutId} className={ROW}>
            <span className="text-sm wrap-anywhere">
              {say("coachChat.planChange.workoutOption", {
                name: workout.name,
                minutes: format.number(workout.minutes, { useGrouping: false }),
              })}
            </span>
            <KeepFocusButton
              variant="outline"
              className="justify-self-end max-md:justify-self-start"
              data-usage="plan-change.today-choice.review"
              disabled={commands.busy || paused}
              onClick={(event) => {
                markArrivalFrom(event.currentTarget);
                void commands.preview({ kind: "choose-workout", workoutId: workout.workoutId });
              }}
            >
              {say("coachChat.planChange.reviewWorkout", { name: workout.name })}
            </KeepFocusButton>
          </li>
        ))}
        {choice.blocked.map((workout) => (
          <li key={workout.workoutId} className={ROW}>
            <span className="text-sm wrap-anywhere">{workout.name}</span>
            <span className="text-right text-sm wrap-anywhere text-ink-2 max-md:text-left">
              {workout.reason}
            </span>
          </li>
        ))}
      </ul>
      {choice.eligible.length === 0 && choice.reason !== null ? (
        <p className="m-0 text-sm text-ink-2">{choice.reason}</p>
      ) : null}
      <PausedNote paused={paused} outcome={commands.outcome} />
    </CardShell>
  );
}
