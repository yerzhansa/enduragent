import { PLAN_WORKOUT_NOTE_MAX, type PlanCalendarWorkout } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useId, useState, type ReactElement } from "react";
import { useEnduragentStore } from "../../state/store";

const COUNTER_FROM = 450;

const FIELD =
  "block field-sizing-content min-h-14.5 max-h-34.5 w-full resize-none overflow-y-auto rounded-ctl border border-input bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20";

export function WorkoutNote(props: {
  readonly planId: string;
  readonly workout: PlanCalendarWorkout;
}): ReactElement | null {
  const { say, format } = usePhrasebook();
  const state = useEnduragentStore((store) => store.calendarWorkoutNote);
  const actions = useEnduragentStore((store) => store.calendarWorkoutNoteActions);
  const id = useId();
  const { workout } = props;
  const [editable] = useState(workout.noteEditable);
  if (!editable) {
    if (workout.note === null) return null;
    return (
      <div className="flex flex-col gap-1" data-workout-note="read-only">
        <h3 className="m-0 text-xs font-semibold text-ink">
          {say("plan.calendar.workout.note.title")}
        </h3>
        <p className="m-0 text-xs break-words whitespace-pre-wrap text-ink-2">
          {workout.note.text}
        </p>
      </div>
    );
  }
  const session = state.kind === "editing" && state.workoutId === workout.id ? state : null;
  const text = session?.text ?? workout.note?.text ?? "";
  const status = session?.status ?? "idle";
  return (
    <div className="flex flex-col gap-1" data-workout-note="editable">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-xs font-semibold text-ink">
          {say("plan.calendar.workout.note.title")}
        </label>
        <span className="text-xs text-ink-2" aria-live="polite" data-workout-note-status={status}>
          {status === "saving"
            ? say("plan.calendar.workout.note.saving")
            : status === "saved"
              ? say("plan.calendar.workout.note.saved")
              : null}
        </span>
      </div>
      <div>
        <textarea
          id={id}
          rows={2}
          maxLength={PLAN_WORKOUT_NOTE_MAX}
          value={text}
          placeholder={say("plan.calendar.workout.note.placeholder")}
          aria-describedby={`${id}-help`}
          className={FIELD}
          onChange={(event) =>
            actions?.type(
              props.planId,
              workout.id,
              event.target.value.slice(0, PLAN_WORKOUT_NOTE_MAX),
            )
          }
          onBlur={() => actions?.blur()}
        />
        <div
          className={
            status === "failed" ? "mt-1 flex items-center justify-between gap-2 text-xs" : undefined
          }
          aria-live="polite"
          data-workout-note-error=""
        >
          {status === "failed" ? (
            <>
              <span className="text-danger">{say("plan.calendar.workout.note.failed")}</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-usage="calendar.workout.note-retry"
                onClick={() => actions?.retry()}
              >
                {say("plan.calendar.workout.note.tryAgain")}
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <div className="flex justify-between gap-3 text-xs text-ink-2">
        <span id={`${id}-help`}>{say("plan.calendar.workout.note.help")}</span>
        {text.length >= COUNTER_FROM ? (
          <span className="whitespace-nowrap tabular-nums" data-workout-note-counter="">
            {say("plan.calendar.workout.note.counter", {
              used: format.number(text.length),
              max: format.number(PLAN_WORKOUT_NOTE_MAX),
            })}
          </span>
        ) : null}
      </div>
    </div>
  );
}
